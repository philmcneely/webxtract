import { documentByline } from "./document-byline.js";
import {documentContent} from "./document.js";
import { trimPage } from "./prune.js";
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
import { chooseBlocks, bodyTextOf } from "./selection.js";
import { extractMetadata } from "./metadata.js";

function round4(v) {
  return Number.isFinite(v)
    ? Math.round(Math.max(0, Math.min(1, v)) * 10_000) / 10_000
    : 0;
}

export function extractWithBundle(html, bundle, options = {}) {
  if (options.mode !== undefined && options.mode !== "document" && options.mode !== "article") {
    throw new TypeError("mode must be 'article' or 'document'");
  }
  const schema = options.mode === "document" ? [] : null;
  const start = schema ? performance.now() : 0;
  const url = options?.url ?? null;
  const root = parseHtml(trimPage(html, options.mode === "document"));
  const blocks = extractBlocks(root);
  // Estimate prose length for scripts that typically omit word separators.
  let segmenter;
  for (const b of blocks) {
    if (b.text.length < 10 || b.wordCount * 6 > b.text.length ||
        !/[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}]{4}/u.test(b.text)) continue;
    segmenter ??= new Intl.Segmenter("und", { granularity: "word" });
    let count = 0;
    for (const part of segmenter.segment(b.text.slice(0, 8192))) if (part.isWordLike) count++;
    b.wordCount = Math.max(count, b.wordCount);
  }
  const meta = extractMetadata(root, schema);
  const pctx = buildPageContext(root, blocks, meta, url);

  const bi = extractBodyFeatures(root, blocks, meta, url, pctx);
  const { base, blockProbs, isArticleProb, span } = runBodyHybrid(
    bundle,
    bi.blockFeatures,
    bi.blockTextTokens,
    bi.pageFeatures,
    blocks.length,
    blocks,
  );

  const thresholds = bundle.manifest.thresholds ?? {};
  const isArticleThresh = thresholds.is_article ?? 0.5;
  // Streamed pages can contain the entire navigation before the headline.
  // Require a single structured article plus substantive paragraphs to rescue them.
  const rescue =
    isArticleProb < isArticleThresh &&
    meta.jsonldArticles.length === 1 &&
    meta.jsonldArticles[0].authors.length &&
    blocks.some(
      (b) => b.tag === "h1" && b.text === meta.jsonldArticles[0].headline,
    ) &&
    blocks.filter(
      (b) =>
        b.tag === "p" &&
        b.wordCount >= 25 &&
        !b.context.inNav &&
        !b.context.chromeClassFlags.size,
    ).length >= 6;
  const isArticle =
    isArticleProb >= isArticleThresh ||
    Boolean(rescue) ||
    (blocks.some((b) => b.tag === "h1") &&
      blocks.filter(
        (v, i) => v.tag === "p" && v.wordCount >= 20 && base[i] > 0.8,
      ).length >= 10);

  if (!isArticle && options.mode !== "document") {
    const negConf = round4(1 - isArticleProb);
    const out = {
      isArticle: false,
      isArticleConfidence: negConf,
      title: null,
      titleConfidence: negConf,
      authors: [],
      authorConfidences: [],
      bylineConfidence: negConf,
      authorPresence: null,
      publishedAt: null,
      publishedAtRaw: null,
      publishedAtConfidence: negConf,
      bodyText: null,
      bodyConfidence: negConf,
      bodyBlockIds: [],
    };
    if (options?.trace) {
      out.trace = {
        blocks: blocks.map((b, i) => ({
          id: b.blockId,
          tag: b.tag,
          text: b.text,
          bodyScore: round4(blockProbs[i] ?? 0),
          fields: [],
        })),
        fieldBlocks: { title: [], author: [], date: [], body: [] },
      };
    }
    return out;
  }

  // Body blocks
  const blockThresh = thresholds.body_block ?? 0.5;
  const keptIndices = chooseBlocks(blocks, blockProbs, blockThresh, span);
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
    if (blocks[i].text) bodyParts.push(bodyTextOf(blocks[i]));
    bodyProbSum += blockProbs[i];
  }
  let bodyText = bodyParts.join("\n\n").trim() || null;
  const article = meta.jsonldArticles.find(
    (t) =>
      t.isArticleType &&
      t.inHead &&
      t.headline &&
      (t.headline === meta.ogTitle ||
        t.headline === meta.pageTitleStripped ||
        (t.url && t.url === meta.canonicalUrl) ||
        meta.pageTitleStripped?.startsWith(t.headline.slice(0, 40)) ||
        t.headline === blocks[pctx.bestHeadingIdx]?.text),
  );
  if (
    article?.structuredBody?.length > 1000 &&
    (bodyText?.length || 0) < article.structuredBody.length * 0.2
  ) {
    bodyText = article.structuredBody;
    bodyBlockIds.length = 0;
    keptIndices.length = 0;
  }
  const bodyConf =
    keptIndices.length > 0 ? bodyProbSum / keptIndices.length : 0;

  // Title
  const ti = extractTitleCandidates(root, blocks, meta, url, pctx);
  const titleProbs = runRanker(
    bundle,
    "title",
    "title",
    ti.features,
    ti.textTokens,
    ti.candidates.length,
  );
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

  if (
    meta.ogTitle?.length >= 25 &&
    title?.includes(meta.ogTitle) &&
    meta.ogTitle.length > title.length * 0.48
  )
    title = meta.ogTitle;
  // Date
  const di = extractDateCandidates(root, blocks, meta, null, url, pctx);
  const dateProbs = runDateHybrid(
    bundle,
    di.features,
    di.contextTokens,
    di.candidates.length,
  );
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
    const has = (i, j) => di.features[i * 52 + j];
    if ((has(bestD, 5) || has(bestD, 9)) && !has(bestD, 6) && !has(bestD, 7)) {
      const pub = di.candidates.findIndex(
        (c, i) =>
          has(i, 6) &&
          (has(i, 7) || has(i, 8)) &&
          c.iso < di.candidates[bestD].iso,
      );
      if (pub >= 0) bestD = pub;
    }
    // Prefer an explicit publication timestamp to an adjacent local day.
    const stamp = meta.metaDates.find(
      (d) =>
        /^(article:published_time|dc.date|datepublished)$/i.test(d.sourceKey) &&
        !d.isModifiedOnly &&
        /^\d{4}-\d{2}-\d{2}/.test(d.rawValue),
    );
    const published =
      stamp?.rawValue ||
      (article?.headline === title ? article.datePublished : null);
    const pubIndex = published
      ? di.candidates.findIndex((c) => c.iso === published.slice(0, 10))
      : -1;
    if (
      pubIndex >= 0 &&
      ((stamp?.sourceKey === "article:published_time" &&
        meta.jsonldArticles.some((t) => t.datePublished === stamp.rawValue)) ||
        (!stamp &&
          article.dateModified?.startsWith(di.candidates[bestD].iso)) ||
        Math.abs(
          Date.parse(di.candidates[bestD].iso) -
            Date.parse(di.candidates[pubIndex].iso),
        ) <= 86400000 ||
        has(bestD, 5) ||
        has(bestD, 9))
    )
      bestD = pubIndex;
    const missProb = dateProbs[di.candidates.length];
    const missing = hasDateGbdt
      ? missProb >= dateMissingThresh
      : missProb >= dateMissingThresh || missProb > dateProbs[bestD];
    if (
      missing &&
      (pubIndex < 0 || (stamp && !stamp.sourceKey.includes("published")))
    ) {
      publishedAt = null;
      publishedAtRaw = null;
      dateConf = missProb;
    } else {
      if (missing && pubIndex >= 0) bestD = pubIndex;
      const chosenDate = di.candidates[bestD];
      publishedAt = chosenDate.iso;
      publishedAtRaw = chosenDate.rawExamples[0] ?? chosenDate.iso;
      dateConf = dateProbs[bestD];
      predDateBlockIndices = chosenDate.blockIndices;
    }
  }

  // An index page can have a last-modified stamp but no publication date.
  // An explicit byline date or a publishing signal still takes precedence.
  if (schema && publishedAt && !predDateBlockIndices.length &&
      meta.metaDates.some(d => d.isModifiedOnly && d.rawValue.startsWith(publishedAt)) &&
      !meta.metaDates.some(d => !d.isModifiedOnly) &&
      !meta.jsonldArticles.some(a => a.datePublished) &&
      meta.ogType !== "article") {
    publishedAt = publishedAtRaw = null;
    dateConf = dateProbs[di.candidates.length] ?? 0;
  }
  // Older static articles sometimes put creation and modification on a single line.
  if (!publishedAt) {
    const m = blocks
      .at(-1)
      ?.text.match(/\bCreated\s+(\d\d)-(\d\d)-(\d{4}).*Last Modified/i);
    if (
      m &&
      Date.parse(m[3] + "-" + m[1] + "-" + m[2]) > 0 &&
      new Date(m[3] + "-" + m[1] + "-" + m[2]).getUTCDate() === +m[2]
    ) {
      publishedAt = m[3] + "-" + m[1] + "-" + m[2];
      publishedAtRaw = m[0];
      dateConf = 0;
    }
  }
  // Authors (Stage 2)
  const ai = extractAuthorCandidates(root, blocks, meta, null, null, url, pctx);
  const authorUsesStage1 = Boolean(bundle.manifest.author_uses_stage1);
  const s2Features = authorUsesStage1
    ? attachStage1AuthorFeatures(
        ai.features,
        ai.candidates,
        base,
        title,
        predTitleBlockIdx,
        predDateBlockIndices,
        blockThresh,
      )
    : ai.features;
  const candBlockIndices = ai.candidates.map((c) => c.blockIndices);
  const { scores: authorProbs, present } = runAuthorHybrid(
    bundle,
    s2Features,
    ai.nameTokens,
    ai.contextTokens,
    candBlockIndices,
    ai.candidates.length,
  );
  const authorThresh = thresholds.author ?? 0.5;
  const authors = [];
  const authorConfidences = [];

  // An absence prediction raises the bar for weak names. A strong
  // explicit credit can still win when page-level evidence is sparse.
  const threshold = present < 0.2 ? 0.7 : authorThresh;
  const credit = schema && documentByline(root, article, ai.candidates, authorProbs, present, threshold);
  const authorBlockIdxSet = new Set();
  for (let i = 0; i < ai.candidates.length; i++) {
    const name = credit ? credit(i) : authorProbs[i] >= threshold && ai.candidates[i].name;
    if (name) {
      authors.push(name);
      authorConfidences.push(round4(authorProbs[i]));
      for (const biIdx of ai.candidates[i].blockIndices || []) {
        authorBlockIdxSet.add(biIdx);
      }
    }
  }
  const bylineConfidence = round4(authors.length ? present : 1 - present);
  const out = {
    isArticle,
    isArticleConfidence: round4(isArticle ? isArticleProb : 1 - isArticleProb),
    title,
    titleConfidence: round4(titleConf),
    authors,
    authorConfidences,
    bylineConfidence,
    authorPresence: round4(present),
    publishedAt,
    publishedAtRaw,
    publishedAtConfidence: round4(dateConf),
    bodyText,
    bodyConfidence: round4(bodyConf),
    bodyBlockIds,
  };
  if (options?.trace) {
    const bodyIdxSet = new Set(keptIndices);
    const dateIdxSet = new Set(predDateBlockIndices || []);
    const titleIdx =
      predTitleBlockIdx != null && predTitleBlockIdx >= 0 && predTitleBlockIdx < blocks.length
        ? predTitleBlockIdx
        : null;
    const fieldBlocks = { title: [], author: [], date: [], body: [] };
    const traced = blocks.map((b, i) => {
      const fields = [];
      if (titleIdx === i) {
        fields.push("title");
        fieldBlocks.title.push(b.blockId);
      }
      if (authorBlockIdxSet.has(i)) {
        fields.push("author");
        fieldBlocks.author.push(b.blockId);
      }
      if (dateIdxSet.has(i)) {
        fields.push("date");
        fieldBlocks.date.push(b.blockId);
      }
      if (bodyIdxSet.has(i)) {
        fields.push("body");
        fieldBlocks.body.push(b.blockId);
      }
      return {
        id: b.blockId,
        tag: b.tag,
        text: b.text,
        bodyScore: round4(blockProbs[i] ?? 0),
        fields,
      };
    });
    out.trace = { blocks: traced, fieldBlocks };
  }
  if (schema) {
    Object.assign(out, documentContent(root, url, out, blocks, meta, schema));
    out.parseTime = Math.round(performance.now() - start);
  }
  return out;
}
