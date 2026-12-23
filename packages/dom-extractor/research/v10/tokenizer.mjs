// htmlparser2 advances one code unit per switch dispatch. In text and
// quoted attributes only two ASCII delimiters can leave the current state.
// Skip the interior in native RegExp code and process the delimiter normally.
// Keep the upstream paths for tags, comments, special elements and entities.
import fs from "node:fs";
import { parse } from "acorn";
const runs = new Map([
  ["stateText", [60, "/[<&]/g"]],
  ["stateInAttributeValueDoubleQuotes", [34, '/["&]/g']],
  ["stateInAttributeValueSingleQuotes", [39, "/['&]/g"]],
]);
export function accelerate(src) {
  const ast = parse(src, { ecmaVersion: "latest", sourceType: "module" });
  const cls = ast.body.find(
    (n) => n.type === "ExportDefaultDeclaration",
  )?.declaration;
  const method = cls?.body.body.find((n) => n.key?.name === "parse");
  const loop = method?.value.body.body.find((n) => n.type === "WhileStatement");
  const dispatch = loop?.body.body.find((n) => n.type === "SwitchStatement");
  const edits = new Map();
  for (const branch of dispatch?.cases || []) {
    const stmt = branch.consequent[0]?.body?.[0];
    const call = stmt?.expression;
    const name = call?.callee?.property?.name;
    if (!runs.has(name)) continue;
    if (call.arguments[0]?.name !== "c" || edits.has(name))
      throw Error("Unknown tokenizer call");
    const [end, pattern] = runs.get(name);
    const code = `if(c===38||c===${end}){this.${name}(c);}else{
     const delimiter=${pattern}
     delimiter.lastIndex=this.index-this.offset+1
     const next=delimiter.test(this.buffer)?delimiter.lastIndex-1:this.buffer.length
     // The upstream dispatch increments index at the end of the loop.
     this.index=this.offset+next-1
   }`;
    edits.set(name, { stmt, code });
  }
  if (edits.size !== runs.size) throw Error("Unexpected htmlparser2 dispatch");
  for (const { stmt, code } of [...edits.values()].sort(
    (a, b) => b.stmt.start - a.stmt.start,
  ))
    src = src.slice(0, stmt.start) + code + src.slice(stmt.end);
  return src;
}
export const skipRuns = {
  name: "skip-runs",
  setup(build) {
    build.onLoad(
      { filter: /htmlparser2[/\\]dist[/\\]esm[/\\]Tokenizer\.js$/ },
      ({ path }) => ({ contents: accelerate(fs.readFileSync(path, "utf8")) }),
    );
  },
};
