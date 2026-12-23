// Checks sync/sync.js before it goes live (needs: npm i typescript).
// 1) code sent to the browser with page.evaluate(...) must not use variables of the Node script (they don't exist in the page;
//    e.g. Node's crypto.randomInt broke every sync round on 22 Dec 2026).
// 2) exports the main page function so smoke.js can run it on the test app.
const ts = require('typescript'), path = require('path'), fs = require('fs');
const file = path.join(__dirname, '..', 'sync', 'sync.js');
const prog = ts.createProgram([file], { allowJs: true, checkJs: false, noEmit: true, target: ts.ScriptTarget.ES2022, lib: ['lib.es2022.d.ts', 'lib.dom.d.ts'], types: [] });
const chk = prog.getTypeChecker(), sf = prog.getSourceFile(file);
const fns = [], bad = [], susp = [];
(function walk(n) {
  if (ts.isCallExpression(n) && ts.isPropertyAccessExpression(n.expression) && n.expression.name.text === 'evaluate' && n.arguments.length && (ts.isArrowFunction(n.arguments[0]) || ts.isFunctionExpression(n.arguments[0]))) {
    const f = n.arguments[0]; fns.push(f);
    (function inner(m) {
      if (ts.isIdentifier(m)) {
        const p = m.parent;
        const isName = (ts.isPropertyAccessExpression(p) && p.name === m) || (ts.isPropertyAssignment(p) && p.name === m) || (ts.isMethodDeclaration(p) && p.name === m) || (ts.isBindingElement(p) && p.propertyName === m);
        if (!isName) {
          const sym = ts.isShorthandPropertyAssignment(p) ? chk.getShorthandAssignmentValueSymbol(p) : chk.getSymbolAtLocation(m);
          const d = sym && sym.declarations && sym.declarations[0];
          if (d && d.getSourceFile() === sf && (d.pos < f.pos || d.end > f.end)) {
            const lc = sf.getLineAndCharacterOfPosition(m.getStart());
            const mem = ts.isPropertyAccessExpression(p) && p.expression === m ? p.name.text : null;
            susp.push({ name: m.text, mem, line: lc.line + 1 });
          }
        }
      }
      ts.forEachChild(m, inner);
    })(f.body);
  }
  ts.forEachChild(n, walk);
})(sf);
// a name that is also a browser global (crypto, fetch…) is fine in the page, as long as the member used exists in the browser too
if (susp.length) {
  const tmp = path.join(require('os').tmpdir(), 'vk-globals-check.js');
  const names = [...new Set(susp.map((x) => x.name))];
  fs.writeFileSync(tmp, names.map((x) => 'void (' + x + ');').join('\n'));
  const p2 = ts.createProgram([tmp], { allowJs: true, noEmit: true, target: ts.ScriptTarget.ES2022, lib: ['lib.es2022.d.ts', 'lib.dom.d.ts'], types: [] });
  const c2 = p2.getTypeChecker(), s2 = p2.getSourceFile(tmp), G = {};
  (function w(n) { if (ts.isIdentifier(n)) { const sy = c2.getSymbolAtLocation(n); if (sy) G[n.text] = c2.getTypeOfSymbolAtLocation(sy, n); } ts.forEachChild(n, w); })(s2);
  for (const x of susp) {
    const t = G[x.name];
    if (t && (!x.mem || t.getProperty(x.mem))) continue;
    bad.push('line ' + x.line + ': "' + x.name + (x.mem ? '.' + x.mem : '') + '" comes from the Node script, it does not exist inside the page');
  }
}
const main = fns.find((f) => /\bA\b.*\bTODAY\b.*\bDRY\b.*\bTMR\b/.test(f.parameters.map((p) => p.getText()).join(',')));
module.exports = { count: fns.length, bad, mainSrc: main ? main.getText() : null };
if (require.main === module) { console.log(fns.length + ' page functions'); bad.forEach((b) => console.log('BAD ' + b)); process.exit(bad.length ? 1 : 0); }
