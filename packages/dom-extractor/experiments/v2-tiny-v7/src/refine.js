import params from "./parameters.js";
export function refine(c, x, p, chosen, blocks, meta) {
  // A standalone "Written by" line can credit the original writer of a syndicated post.
  const [cols, bias, coef] = params,
    f = (i, j) => x[80 * i + j],
    ids = [...chosen];
  // Keep separate people on a shared credit line, even if only one is in metadata.
  const line = c.flatMap((a, i) =>
    f(i, 5) &&
    f(i, 55) &&
    p[i] > 0.8 &&
    !f(i, 52) &&
    !f(i, 27) &&
    !f(i, 36) &&
    a.blockIndices.some(
      (j) =>
        /^by /i.test(blocks[j].text) &&
        blocks[j].text.toLowerCase().includes(a.name.toLowerCase()) &&
        !/ contributor$/i.test(a.name),
    )
      ? [i]
      : [],
  );
  if (
    line.length >= 2 &&
    line.length < 4 &&
    (!ids.length ||
      line.length === 2 ||
      ids.some((i) => f(i, 52) || f(i, 24))) &&
    line.every((i) =>
      c[i].blockIndices.some((j) => c[line[0]].blockIndices.includes(j)),
    )
  )
    return new Set(line);
  const explicit = c.flatMap((a, i) =>
    f(i, 67) &&
    f(i, 29) &&
    f(i, 55) &&
    a.blockIndices.some(
      (j) =>
        /^written by\s*:?\s+/i.test(blocks[j].text) &&
        blocks[j].wordCount <= 6 &&
        !blocks[j].context.chromeClassFlags.size,
    )
      ? [i]
      : [],
  );
  if (explicit.length === 1 && ids.every((i) => f(i, 27) || f(i, 52)))
    return new Set(explicit);
  for (const i of ids) {
    const a = c[i],
      name = a.name;
    if (
      f(i, 44) &&
      f(i, 56) &&
      a.blockIndices.every((j) => /posted this$/i.test(blocks[j].text))
    )
      chosen.delete(i);
    const others = ids.filter((j) => j !== i),
      z = Math.max(0, ...others.map((j) => p[j]));
    const vals = [
      ...cols.map((j) => f(i, j)),
      p[i],
      p[i] - z,
      +(p[i] >= z),
      +others.some((j) => f(j, 24)),
      +others.some((j) => f(j, 7) || f(j, 2) || f(j, 3)),
    ];
    const score = vals.reduce((s, v, j) => s + v * coef[j], bias);
    const structured =
      f(i, 2) || f(i, 3) || f(i, 4) || f(i, 5) || f(i, 7) || a.seenInMeta;
    if (
      /^(?:no author|anonymous author|reply)$/i.test(name) ||
      (f(i, 27) && !f(i, 0) && !f(i, 16) && f(i, 19)) ||
      (f(i, 36) &&
        !f(i, 20) &&
        !f(i, 2) &&
        !f(i, 3) &&
        !f(i, 43) &&
        !meta.jsonldArticles.some(
          (t) => t.isArticleType && t.authors.some((n) => n.name === name),
        )) ||
      (!a.seenInMeta &&
        !f(i, 2) &&
        !f(i, 3) &&
        ((f(i, 41) && f(i, 31) && f(i, 6) && f(i, 50)) ||
          (f(i, 12) && f(i, 41) && f(i, 46) && !structured && f(i, 42) === 1) ||
          (!f(i, 67) &&
            (f(i, 41) || (f(i, 7) && !f(i, 4))) &&
            a.blockIndices.every((j) =>
              blocks[j].context.chromeClassFlags.has("sidebar"),
            )))) ||
      (!structured &&
        ((f(i, 27) && f(i, 52)) ||
          (f(i, 6) && f(i, 46) && f(i, 47) && name === name.toUpperCase())))
    )
      chosen.delete(i);
    if (
      others.some((j) => f(j, 7) && f(j, 55) && f(j, 57) && p[j] > 0.9) &&
      f(i, 7) &&
      f(i, 46) &&
      (/[⋅]/.test(name) || /^questions$/i.test(name))
    )
      chosen.delete(i);
    if (
      f(i, 27) &&
      f(i, 56) &&
      others.some((j) => f(j, 24) && f(j, 55) && f(j, 5))
    )
      chosen.delete(i);
    if (others.length && /^(?:ms|rdn|phd|md|mph|mba)$/i.test(name))
      chosen.delete(i);
    if (
      others.length &&
      (ids.length < 4 ||
        !structured ||
        (others.some((j) => f(j, 24)) && !f(i, 24))) &&
      (score < 0 ||
        /^(?:by |special to )|(?:\.com| contributor| writer| reporter)$/i.test(
          name,
        )) &&
      !f(i, 3) &&
      !(f(i, 5) && f(i, 7) && f(i, 56) && p[i] > 0.95 && !name.includes("."))
    )
      chosen.delete(i);
    if (
      others.some((j) => f(j, 24) && f(j, 55)) &&
      /^[A-Z]{5,}$/.test(name) &&
      !f(i, 19)
    )
      chosen.delete(i);
    if (
      !structured &&
      f(i, 41) &&
      f(i, 56) &&
      a.blockIndices.some((j) => /\bby .*\bby /i.test(blocks[j].text))
    )
      chosen.delete(i);
    if (
      !structured &&
      !f(i, 10) &&
      !f(i, 67) &&
      !f(i, 8) &&
      (!f(i, 46) || (f(i, 44) && f(i, 9)))
    )
      chosen.delete(i);
    if (
      !a.seenInMeta &&
      /^the\s+\S+$/i.test(name) &&
      !f(i, 7) &&
      !f(i, 5) &&
      !f(i, 2)
    )
      chosen.delete(i);
  }
  if (!chosen.size && !ids.length) {
    const sole = c.flatMap((a, i) =>
      f(i, 20) &&
      f(i, 56) &&
      f(i, 57) &&
      !f(i, 25) &&
      blocks[0]?.text.startsWith(a.name + "'s")
        ? [i]
        : [],
    );
    if (sole.length === 1) chosen.add(sole[0]);
  }
  if (!chosen.size && ids.length <= 1) {
    // Recover a named person when the only visible candidate came from a comment.
    const people = c.flatMap((a, i) =>
      f(i, 16) &&
      f(i, 19) &&
      f(i, 55) &&
      !f(i, 36) &&
      !f(i, 27) &&
      !f(i, 0) &&
      ids.some((j) => f(j, 36))
        ? [i]
        : [],
    );
    if (people.length === 1) chosen.add(people[0]);
  }
  if (
    !chosen.size ||
    ids.every(
      (i) =>
        c[i].blockIndices.length > 2 &&
        blocks.filter((b) => b.tag === "caption").length >= 3 &&
        f(i, 56),
    )
  ) {
    const credit = c.findIndex((a, i) =>
      a.blockIndices.some((j) => {
        const b = blocks[j];
        return (
          b.wordCount <= 3 &&
          ((f(i, 31) &&
            f(i, 29) &&
            f(i, 6) &&
            /^[A-Z]{2,8}$/.test(a.name) &&
            b.text === a.name) ||
            (/\|$/.test(b.text) &&
              b.text.includes(a.name) &&
              f(i, 30) &&
              p[i] > 0.55 &&
              /publish/i.test(b.element.ancestors()[0]?.attrs.class || "")))
        );
      }),
    );
    if (credit >= 0) return new Set([credit]);
  }
  if (!chosen.size) {
    const supported = c.flatMap((a, i) =>
      (f(i, 2) && f(i, 4) && f(i, 7) && f(i, 48) && !f(i, 36) && p[i] > 0.3) ||
      (f(i, 16) && f(i, 19) && f(i, 22) && !f(i, 18) && f(i, 55) && !f(i, 27))
        ? [i]
        : [],
    );
    if (supported.length === 1) chosen.add(supported[0]);
  }
  return chosen;
}
