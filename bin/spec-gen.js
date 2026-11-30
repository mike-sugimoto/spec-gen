#!/usr/bin/env node
import { main } from '../src/cli.js';

main(process.argv.slice(2)).then(
  (code) => process.exit(code ?? 0),
  (err) => {
    console.error(`spec-gen: ${err.message}`);
    if (process.env.SPEC_GEN_DEBUG) console.error(err.stack);
    process.exit(err.exitCode ?? 1);
  },
);
