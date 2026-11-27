#!/usr/bin/env -S node --experimental-strip-types --disable-warning=ExperimentalWarning
import { run } from './cli.ts';

process.exitCode = await run(process.argv.slice(2));
