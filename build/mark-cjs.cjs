// The package is "type": "module", so Node would read lib/cjs/*.js as ES modules.
// This file, next to them, says they are CommonJS.
const fs = require('fs');
const path = require('path');

fs.writeFileSync(path.join(__dirname, '..', 'lib', 'cjs', 'package.json'), '{ "type": "commonjs" }\n');
