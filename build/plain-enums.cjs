// The types that are published have plain enums, instead of `const enum`.
//
// The values of a `const enum` are copied into who uses them, and that is good inside the library. But a project that
// compiles each file on its own (`isolatedModules`: Vite, esbuild, Babel, ts-jest...) cannot do it, and TypeScript
// refuses to let it use them at all. The objects are in the JavaScript anyway, as for a plain enum.
const fs = require('fs');
const path = require('path');

for (const format of ['esm', 'cjs']) {
	const file = path.join(__dirname, '..', 'lib', format, 'main.d.ts');
	const types = fs.readFileSync(file, 'utf8');
	fs.writeFileSync(file, types.replace(/\bdeclare const enum\b/g, 'declare enum'));
}
