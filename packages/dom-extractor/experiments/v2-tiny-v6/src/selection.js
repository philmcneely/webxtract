// Keep the order used by the models. Scores remain the original, uncalibrated
// forest outputs even when structural evidence changes the final selection.
export function chooseAuthors(c, x, p, cut) {
  // Indices refer to the feature table in candidates.js. Columns 0..69
  // describe the candidate, 70..79 summarize first-stage predictions.
  const f = (i, j) => x[i * 80 + j]
  const ids = c.map((_,i) => i)
  const confirmed = i => f(i,20) && f(i,16) && f(i,19)
  const direct = i => f(i,2) || f(i,3) || f(i,7) || f(i,8)
  const selected = new Set(ids.filter(i => p[i] >= cut))
  const linked = ids.filter(i => selected.has(i) && direct(i))
  const noise = /^(?:read|more posts|show more|read more|post authors?|byline|tagged|posted(?: on| at)?|updated(?: on)?|legal notice|in category|verified expert in|expertise|more about .+|view all posts.*)$/i
  // A profile link can disambiguate a credit line with multiple affiliations.
  for (const i of selected) {
    if (noise.test(c[i].name) && !c[i].seenInMeta) selected.delete(i)
    // A possessive excerpt is not itself a byline.
    if (/^from\s.+['’]s$/i.test(c[i].name) && !c[i].seenInMeta) selected.delete(i)
    // Remove topics even if the enclosing byline says "by".
    if (!c[i].seenInMeta && !direct(i) && (/^#/.test(c[i].name) || f(i,66))) selected.delete(i)
    // A homepage link in the masthead can carry rel=author even when
    // the page has a separate, corroborated personal credit.
    if (f(i,27) && f(i,31) && f(i,41) && !c[i].seenInMeta && ids.some(confirmed)) selected.delete(i)
    if (direct(i) || c[i].seenInMeta) continue
    if (f(i,56) && f(i,48) && f(i,12) && !f(i,4) && !f(i,5) && !f(i,46)) selected.delete(i)
    if (f(i,56) && !f(i,9) && f(i,48) && linked.some(j=>f(j,2) && confirmed(j))) selected.delete(i)
    if (f(i,27) && f(i,36) && f(i,31) && !f(i,46) && !f(i,5)) selected.delete(i)
    if (f(i,56) && (f(i,69) || (p[i] < .85 && !f(i,46) && !f(i,5) && !f(i,2) && !f(i,3))) && !f(i,9) && ids.some(j => j !== i && selected.has(j) && f(j,55))) selected.delete(i)
    if (linked.length >= 2 && linked.filter(j => c[j].blockIndices.some(k => c[i].blockIndices.includes(k))).length >= 2) selected.delete(i)
    if (linked.some(j => f(j,2) && c[i].normKey.split(' ').at(-1) === c[j].normKey.split(' ').at(-1) && /[()]/.test(c[i].name))) selected.delete(i)
  }
  // Ignore weak byline fragments next to an author independently confirmed
  // by the page's metadata and the structured article record.
  if (ids.some(i => confirmed(i) && selected.has(i))) {
    for (const i of selected) {
      if (!direct(i) && !c[i].seenInMeta && !f(i,9) && f(i,4) && f(i,67) && !f(i,5)) selected.delete(i)
    }
  }
  // The trees also score candidates from the surrounding prose. Require a
  // credit signal before treating a prose mention or topic list as a byline.
  const credit = i => c[i].seenInMeta || f(i,2) || f(i,3) || f(i,4) || f(i,5) || f(i,7) || f(i,10) || f(i,67)
  if (![...selected].some(credit)) {
    for (const i of selected) {
      const signed = f(i,46) && !f(i,32) && (!f(i,72) || f(i,45) || f(i,43) || f(i,8))
      const plausible = !f(i,32) && ((f(i,55) && (f(i,57) || f(i,52)) && (!f(i,72) || (f(i,8) && selected.size >= 3))) || (f(i,56) && f(i,48) && (f(i,8) || f(i,49))))
      if (!signed && !plausible) selected.delete(i)
    }
  }
  // Only fall back to metadata if the model did not find credible authors.
  if (![...selected].some(i => direct(i) || f(i,4) || f(i,5) || f(i,46) || c[i].seenInMeta)) {
    const meta = ids.filter(i => (f(i,20) || f(i,21)) && f(i,23) && !f(i,52) && f(i,55) && (f(i,57) || confirmed(i)))
    if (meta.length) return new Set(meta)
  }
  // A single structured person can resolve an empty result when the page
  // visibly credits them or provides a structured, named profile URL.
  if (!selected.size) {
    const people = ids.filter(i => f(i,16) && f(i,19) && (f(i,0) || ((f(i,15) || f(i,27)) && f(i,18) && f(i,55) && f(i,57))) && !f(i,35) && !f(i,36))
    if (people.length === 1) selected.add(people[0])
  }
  // Standalone author biography with a profile link and no competing byline.
  if (!selected.size) {
    const profiles = ids.filter(i => f(i,4) && f(i,7) && f(i,13) && f(i,45) &&
      f(i,55) && f(i,57) && !f(i,35) && !f(i,36) && !f(i,52))
    if (profiles.length === 1) selected.add(profiles[0])
  }
  return selected
}

const prose = new Set(['p','blockquote','table','pre','dt','dd','figcaption','h3'])
export function chooseBlocks(b,p,cut,rescue,page) {
  // Recover long articles hidden by a streamed layout or a misplaced aside.
  let first=-1, end=-1
  if (rescue) {
    for (let i=0;i<b.length;i++) {
      const q=b[i]
      if(q.tag !== 'p' || q.wordCount < 12 || q.context.inNav || q.context.chromeClassFlags.size) continue
      if(first<0) first=i
      end=i
    }
  } else if (page.maxContiguousProseWords > 500 && b[page.proseStartIdx]?.context.inAside) {
    first=page.proseStartIdx
    end=page.proseEndIdx
  }
  const accepted = []
  let last = -1
  for (let i=0; i<b.length; ++i) {
    const v=b[i], flags=v.context.chromeClassFlags
    if (flags.has('related') || flags.has('recommend') || flags.has('newsletter') || flags.has('cookie') || flags.has('consent')) continue
    // A document embedded inside the article can itself quote a thread.
    if (flags.has('comment') && !(v.context.inArticle && v.element.ancestors().some(a=>a.tag==='body' && a.context.inArticle))) continue
    if (p[i] < cut && !(i>=first && i<=end && !flags.size && !v.context.inNav && !v.context.inFooter)) {
      const content = v.context.extractionClassFlags
      const substantial = (content.has('post-content') || content.has('entry-content') || content.has('article-body')) &&
        v.wordCount >= 100 && v.linkWordCount < v.wordCount / 3 && !v.isHidden
      if (!substantial && !(v.tag === 'table' && v.context.inArticle && p[i] >= .3)) continue
    }
    if (last >= 0) {
      for (let j=last+1;j<i;j++) {
        const q=b[j],ctx=q.context
        if (prose.has(q.tag) && !ctx.chromeClassFlags.size && !ctx.inNav && !ctx.inFooter && !ctx.isHidden && !ctx.inForm) accepted.push(j)
      }
    }
    accepted.push(i)
    last=i
  }
  // A wrapper can mark the entire article as related. Keep the model's
  // original selection if structural filtering removed every block.
  if (!accepted.length) for(let i=0;i<p.length;i++) if (p[i]>=cut) accepted.push(i)
  // A responsive layout can render the full text twice. Only collapse
  // copies when several long paragraphs repeat in order.
  if(accepted.length>=6) {
    const long=accepted.filter(i => b[i].wordCount >= 20)
    if(long.length >= 6 && long.length%2 === 0) {
      const n=long.length/2
      if(long.slice(n).every((j,i) => b[long[i]].text===b[j].text)) {
        return accepted.filter(i=>i<long[n])
      }
    }
  }
  return accepted
}
