# linejudge-core

The engine behind [linejudge](https://github.com/manojkamedi/linejudge#readme). Use the `linejudge`
package for the command line. Use this one to build the checks into another tool.

```js
import { createNodeHost, lint } from "linejudge-core";

const { diagnostics } = await lint({ host: createNodeHost(), root: process.cwd() });
```

All file access goes through the `host` object, so an editor can pass its own. Positions count from
zero in UTF-16 code units, as editors do.
