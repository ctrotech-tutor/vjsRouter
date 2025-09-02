// File: rollup.config.js

import { nodeResolve } from '@rollup/plugin-node-resolve';
import { terser } from 'rollup-plugin-terser';
import { babel } from '@rollup/plugin-babel';
import { glob } from 'glob';

const isProduction = !process.env.ROLLUP_WATCH;

// We now only have one configuration: the client-side build.
export default {
  // Input for the client-side part of the library.
  input: glob.sync('src/core/**/*.js').concat(glob.sync('src/utils/**/*.js')),
  
  output: {
    dir: 'dist/chunks',
    format: 'esm',
    sourcemap: true,
    entryFileNames: '[name].js',
    chunkFileNames: '[name]-[hash].js',
  },
  
  plugins: [
    babel({ 
      babelHelpers: 'bundled', 
      exclude: 'node_modules/**' 
    }),
    nodeResolve(),
    isProduction && terser(),
  ],
};
