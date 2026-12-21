import {hasCredit} from "./presence.js";
/**
 * Pure-JS V2 Semantic HTML Article & Metadata Extractor.
 *
 * Mirrors `eng_universe/extraction/v2/runtime.py` with zero linkedom, zero PyTorch,
 * and zero scikit-learn dependencies.
 */

import {
  attachStage1AuthorFeatures,
  buildPageContext,
  extractAuthorCandidates,
  extractBodyFeatures,
  extractDateCandidates,
  extractTitleCandidates,
} from "./candidates.js";
import { extractBlocks, parseHtml } from "./html-tree.js";
import {
  runAuthorHybrid,
  runBodyHybrid,
  runDateHybrid,
  runRanker,
} from "./compact.js";
import { chooseAuthors, chooseBlocks } from "./selection.js";
import { extractMetadata } from "./metadata.js";

function round4(v) {
  return Number.isFinite(v) ? Math.round(Math.max(0, Math.min(1, v)) * 10_000) / 10_000 : 0;
}

/**
 * Run end-to-end V2 semantic extraction on raw HTML using a loaded JS V2 bundle.
 *
 * @param {string} html Raw HTML string
 * @param {object} bundle Loaded bundle from `v2-model.generated.js`
 * @param {{ url?: string | null }} [options]
 */
export function extractWithBundle(html, bundle, options = {}) {
  const url = options?.url ?? null;
  const root = parseHtml(html);
  const blocks = extractBlocks(root);
  const meta = extractMetadata(root);
  const pctx = buildPageContext(root, blocks, meta, url);

  const bi = extractBodyFeatures(root, blocks, meta, url, pctx);
  const { blockProbs, isArticleProb } = runBodyHybrid(
    bundle,
    bi.blockFeatures,
    bi.blockTextTokens,
    bi.pageFeatures,
    blocks.length
  );

  const thresholds = bundle.manifest.thresholds ?? {};
  const isArticleThresh = thresholds.is_article ?? 0.5;
  // Streamed pages can contain the entire navigation before the headline.
  // Require a single structured article plus substantive paragraphs to rescue them.
  const rescue = isArticleProb < isArticleThresh && meta.jsonldArticles.length === 1 &&
    meta.jsonldArticles[0].authors.length && blocks.some(b => b.tag === 'h1' && b.text === meta.jsonldArticles[0].headline) &&
    blocks.filter(b => b.tag === 'p' && b.wordCount >= 25 && !b.context.inNav && !b.context.chromeClassFlags.size).length >= 6;
  const isArticle = isArticleProb >= isArticleThresh || Boolean(rescue);

  if (!isArticle) {
    const negConf = round4(1 - isArticleProb);
    return {
      isArticle: false,
      isArticleConfidence: negConf,
      title: null,
      titleConfidence: negConf,
      authors: [],
      authorConfidences: [],
      bylineConfidence: negConf,
      bylineSuppressed: false,
      publishedAt: null,
      publishedAtRaw: null,
      publishedAtConfidence: negConf,
      bodyText: null,
      bodyConfidence: negConf,
      bodyBlockIds: [],
    };
  }

  // Body blocks
  const blockThresh = thresholds.body_block ?? 0.5;
  const keptIndices = chooseBlocks(blocks, blockProbs, blockThresh, rescue, pctx);
  if (keptIndices.length === 0 && blockProbs.length > 0) {
    let bestB = 0;
    for (let i = 1; i < blockProbs.length; i += 1) {
      if (blockProbs[i] > blockProbs[bestB]) bestB = i;
    }
    keptIndices.push(bestB);
  }
  const bodyBlockIds = keptIndices.map((i) => blocks[i].blockId);
  const bodyParts = [];
  let bodyProbSum = 0;
  for (const i of keptIndices) {
    if (blocks[i].text) bodyParts.push(blocks[i].text);
    bodyProbSum += blockProbs[i];
  }
  const bodyText = bodyParts.join("\n\n").trim() || null;
  const bodyConf = keptIndices.length > 0 ? bodyProbSum / keptIndices.length : 0;

  // Title
  const ti = extractTitleCandidates(root, blocks, meta, url, pctx);
  const titleProbs = runRanker(bundle, "title", "title", ti.features, ti.textTokens, ti.candidates.length);
  let predTitleBlockIdx = pctx.bestHeadingIdx;
  let title = null;
  let titleConf = titleProbs[ti.candidates.length] ?? 0;
  if (ti.candidates.length > 0) {
    let bestT = 0;
    for (let i = 1; i < ti.candidates.length; i += 1) {
      if (titleProbs[i] > titleProbs[bestT]) bestT = i;
    }
    const chosenTitle = ti.candidates[bestT];
    title = chosenTitle.text;
    titleConf = titleProbs[bestT];
    if (chosenTitle.blockIdx !== null) predTitleBlockIdx = chosenTitle.blockIdx;
  }

  // Date
  const di = extractDateCandidates(root, blocks, meta, null, url, pctx);
  const dateProbs = runDateHybrid(bundle, di.features, di.contextTokens, di.candidates.length);
  const dateMissingThresh = thresholds.date_missing ?? 0.5;
  const hasDateGbdt = (bundle.manifest.gbdt_groups ?? []).includes("date");
  let publishedAt = null;
  let publishedAtRaw = null;
  let dateConf = dateProbs[di.candidates.length] ?? 0;
  let predDateBlockIndices = [];

  if (di.candidates.length > 0) {
    let bestD = 0;
    for (let i = 1; i < di.candidates.length; i += 1) {
      if (dateProbs[i] > dateProbs[bestD]) bestD = i;
    }
    // A modification timestamp can look more prominent than the published date.
    const has = (i, j) => di.features[i * 52 + j]
    if ((has(bestD,5) || has(bestD,9)) && !has(bestD,6) && !has(bestD,7)) {
      const pub = di.candidates.findIndex((c,i) => has(i,6) && (has(i,7) || has(i,8)) && c.iso < di.candidates[bestD].iso)
      if (pub >= 0) bestD = pub
    }
    const missProb = dateProbs[di.candidates.length];
    const missing = hasDateGbdt
      ? missProb >= dateMissingThresh
      : (missProb >= dateMissingThresh || missProb > dateProbs[bestD]);
    if (missing) {
      publishedAt = null;
      publishedAtRaw = null;
      dateConf = missProb;
    } else {
      const chosenDate = di.candidates[bestD];
      publishedAt = chosenDate.iso;
      publishedAtRaw = chosenDate.rawExamples[0] ?? chosenDate.iso;
      dateConf = dateProbs[bestD];
      predDateBlockIndices = chosenDate.blockIndices;
    }
  }

  // Authors (Stage 2)
  const ai = extractAuthorCandidates(root, blocks, meta, null, null, url, pctx);
  const authorUsesStage1 = Boolean(bundle.manifest.author_uses_stage1);
  const s2Features = authorUsesStage1
    ? attachStage1AuthorFeatures(
        ai.features,
        ai.candidates,
        blockProbs,
        title,
        predTitleBlockIdx,
        predDateBlockIndices,
        blockThresh
      )
    : ai.features;
  const candBlockIndices = ai.candidates.map((c) => c.blockIndices);
  const authorProbs = runAuthorHybrid(
    bundle,
    s2Features,
    ai.nameTokens,
    ai.contextTokens,
    candBlockIndices,
    ai.candidates.length
  );
  const authorThresh = thresholds.author ?? 0.5;
  const authors = [];
  const authorConfidences = [];
  let maxAuthorProb = 0;
  const chosen = chooseAuthors(ai.candidates, s2Features, authorProbs, authorThresh);
  const vetoed = chosen.size > 0 && !hasCredit(s2Features, authorProbs, chosen);
  if (vetoed) chosen.clear();
  for (let i = 0; i < ai.candidates.length; i += 1) {
    const p = authorProbs[i];
    if (p > maxAuthorProb) maxAuthorProb = p;
    if (chosen.has(i)) {
      authors.push(ai.candidates[i].name);
      authorConfidences.push(round4(p));
    }
  }
  const bylineConfidence =
    authorConfidences.length > 0
      ? round4(authorConfidences.reduce((s, c) => s + c, 0) / authorConfidences.length)
      : round4(1 - maxAuthorProb);

  return {
    isArticle: true,
    isArticleConfidence: round4(isArticleProb),
    title,
    titleConfidence: round4(titleConf),
    authors,
    authorConfidences,
    bylineConfidence: vetoed ? null : bylineConfidence,
    bylineSuppressed: vetoed,
    publishedAt,
    publishedAtRaw,
    publishedAtConfidence: round4(dateConf),
    bodyText,
    bodyConfidence: round4(bodyConf),
    bodyBlockIds,
  };
}
