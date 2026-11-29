#!/usr/bin/env node
// A stand-in device-code sign-in: prints where to go and the code, then finishes.
process.stdout.write("Open https://example.test/device to sign in.\n");
process.stderr.write("Your code: WXYZ-1234\n");
setTimeout(() => process.exit(0), 300);
