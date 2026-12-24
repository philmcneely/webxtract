// Specialize the pure, fixed-width feature vectors for the actual fitted trees.
// The training-time reference implementation remains readable in features.js.
import { parse } from "acorn";
import fs from "node:fs";
import weights from "./weights.js";

function inputs(remap) {
  const data = Buffer.from(weights, "base64"),
    all = [];
  let i = 0;
  while (i < data.length) {
    const fields = new Set();
    function visit() {
      const f = data[i++];
      if (f >= 160) {
        if (f === 255 && data[i] === 255) i += 4;
        i++;
        return;
      }
      fields.add(f);
      const indices = remap?.[all.length];
      if (indices) {
        const slot = indices.indexOf(f);
        if (slot < 0) throw Error("Unmapped model input");
        data[i - 1] = slot;
      }
      i += 2;
      visit();
      visit();
    }
    i += 4;
    for (let n = data[i++]; n > 0; n--) visit();
    all.push(fields);
  }
  if (i !== data.length || all.length !== 10)
    throw Error("Unknown checkpoint layout");
  return remap ? data : all;
}
const [, title, author, date, root, semantic, structure, , passage] = inputs();
const mask = new Set([...semantic, ...structure, ...passage]);
// All three block forests must address the same
// compact feature vector. Remap split indices only, never thresholds or leaves.
const compact = (set) => Array.from(set).sort((a, b) => a - b);
const rootSlots = compact(root),
  bodySlots = compact(mask);
export const packedWeights = inputs([
  null,
  null,
  null,
  null,
  rootSlots,
  bodySlots,
  bodySlots,
  null,
  bodySlots,
  null,
]);
const metadata = new Set([...title, ...date]);
function lower(source, name) {
  const ast = parse(source, { ecmaVersion: "latest", sourceType: "module" });
  const expr = (n) => source.slice(n.start, n.end);
  const edits = [];
  let structural, base, neighbors, window, start, end;
  function visit(n) {
    if (!n?.type) return;
    if (n.type === "FunctionDeclaration" && n.id.name === "structural") {
      const result = n.body.body.find(
        (t) => t.type === "ReturnStatement",
      ).argument;
      structural = result.elements
        .flatMap((t) => {
          if (t.type !== "SpreadElement") return [expr(t)];
          const call = t.argument;
          return call.callee.object.elements.map((k) =>
            expr(call.arguments[0].body).replace(/\bk\b/g, expr(k)),
          );
        })
        .map((s) => s.replace(/\bn\./g, "p.").replace(/\bc\./g, "p.context."));
    }
    if (
      n.type === "VariableDeclarator" &&
      n.id.name === "f" &&
      n.init?.type === "ArrayExpression"
    ) {
      const a = n.init.elements;
      if (a.length !== 42 || expr(a[0]) !== "...structural(p)")
        throw Error("Unexpected block layout");
      start = n.start;
      base = a.slice(4).map(expr);
    }
    if (
      n.type === "CallExpression" &&
      n.callee.object?.name === "f" &&
      n.callee.property?.name === "push"
    ) {
      if (n.arguments.length === 4) neighbors = n.arguments.map(expr);
      if (n.arguments.length === 2) window = n.arguments.map(expr);
      if (expr(n) === "f.push(...doc)") end = n.end;
    }
    if (n.type === "AssignmentExpression" && expr(n.left) === "z.x") {
      const a = n.right.callee.object.elements;
      const row = [];
      function push(key, n) {
        for (let i = 0; i < n; i++) row.push(key + "[" + i + "]");
      }
      push("summary(z)", 10);
      push("repeats(z)", 3);
      push("repeats(parent)", 3);
      row.push(...a.slice(3, -1).map(expr));
      push("doc", 13);
      if (row.length !== 53 || Math.max(...root) >= row.length)
        throw Error("Unexpected root layout " + row.length);
      edits.push([
        n.start,
        n.end,
        "z.x=[" + rootSlots.map((i) => "+(" + row[i] + ")").join(",") + "]",
      ]);
    }
    if (
      n.type === "Property" &&
      n.key.name === "x" &&
      n.value.type === "CallExpression" &&
      n.value.callee.object?.type === "ArrayExpression"
    ) {
      const a = n.value.callee.object.elements;
      const isName = name === "author.js",
        fixed = isName ? 23 : 12;
      if (a.length + fixed - 1 !== (isName ? 70 : 48))
        throw Error("Unexpected metadata layout");
      a.slice(1).forEach((k, i) => {
        if (!(isName ? author : metadata).has(fixed + i))
          edits.push([k.start, k.end, "0"]);
      });
    }
    for (const child of Object.values(n)) {
      if (Array.isArray(child)) child.forEach(visit);
      else if (child?.type) visit(child);
    }
  }
  visit(ast);
  if (name === "features.js") {
    const list = structural;
    const add = (s, n) => {
      for (let i = 0; i < n; i++) list.push(s + "[" + i + "]");
    };
    add("flags", 6);
    add("near", 3);
    add("far", 3);
    list.push(...base);
    for (const j of [0, 1, 2, 3])
      list.push(...neighbors.map((s) => s.replace(/\bq\b/g, "q" + j)));
    for (const w of [3, 10])
      list.push(...window.map((s) => s.replace(/\bw\b/g, String(w))));
    add("inner", 10);
    add("outer", 10);
    add("doc", 13);
    add("section", 8);
    if (
      !start ||
      !end ||
      list.length !== 137 ||
      Math.max(...mask) >= list.length
    )
      throw Error("Unexpected model dimensions");
    const row = bodySlots.map((i) => "+(" + list[i] + ")");
    edits.push([
      start,
      end,
      `
      flags=depthStats(paths[i]), near=repeats(paths[i][1]), far=repeats(paths[i][2]),
      q0=blocks[i-2], q1=blocks[i-1], q2=blocks[i+1], q3=blocks[i+2],
      inner=paths[i].length?summary(paths[i][1]||paths[i][0]):Array(10).fill(0),
      outer=paths[i].length?summary(paths[i][2]||paths[i][1]||paths[i][0]):inner,
      f=[${row.join(",")}]`,
    ]);
    const at = source.indexOf("f.map(Number)", end);
    if (at < 0) throw Error("Missing block vector conversion");
    edits.push([at, at + "f.map(Number)".length, "f"]);
  }
  for (const [a, b, value] of edits.sort((a, b) => b[0] - a[0]))
    source = source.slice(0, a) + value + source.slice(b);
  return source;
}
export const specialize = {
  name: "specialize",
  setup(build) {
    build.onLoad(
      { filter: /[/\\]research[/\\]v10[^/\\]*[/\\](author|features)\.js$/ },
      ({ path }) => ({
        contents: lower(
          fs.readFileSync(path, "utf8"),
          path.split(/[/\\]/).at(-1),
        ),
      }),
    );
  },
};

// Marked also instantiates a global plugin registry on import. Project
// just the synchronous primitives used by the HTML renderer, letting
// esbuild tree-shake the registry, hooks and async extension machinery.
export function markdownCore(source) {
  const { body } = parse(source, { ecmaVersion: "latest", sourceType: "module" });
  const bindings = body.find(n => n.type === "ExportNamedDeclaration").specifiers;
  const local = name => bindings.find(s => s.exported.name === name).local.name;
  const ctor = local("Marked");
  const singleton = body.find(n => n.type === "VariableDeclaration" &&
    n.declarations.some(d => d.init?.type === "NewExpression" && d.init.callee.name === ctor));
  if (!singleton) throw Error("Expected Marked's ESM singleton");
  const named = ["Lexer", "Parser", "Renderer"].map(k => local(k) + " as " + k);
  return source.slice(0, singleton.start) + "export {" + named.join(",") + "};";
}
