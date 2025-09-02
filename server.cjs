// File: /vjsrouter/server.cjs
'use strict';

// This path is now guaranteed to work because the "files" array
// in package.json includes the "src" directory.
module.exports = require('./src/server/index.cjs');
