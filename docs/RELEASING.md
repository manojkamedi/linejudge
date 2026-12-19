# Releasing

Pushing a version tag publishes `linejudge-core` and `linejudge` to npm and creates a GitHub release. The
repository stores no npm token: npm trusts the workflow file itself.

## Once, before the first automatic release

Only the owner of the npm account can do these steps.

1. **Create an npm account** with two-factor sign-in: <https://www.npmjs.com/signup>.
2. **Publish the first version by hand.** npm offers the trust setting only for packages that exist.

   ```sh
   npm view linejudge            # has to answer "not found"
   npm login
   npm publish --workspace linejudge-core
   npm publish --workspace linejudge
   ```

   In Windows PowerShell, write `npm.cmd` if `npm` is blocked.
3. **Trust the release workflow.** Do this only when the next release is ready, because npm deletes the
   setting when no release succeeds within two days. Open the settings of each package, for example
   <https://www.npmjs.com/package/linejudge/access>, and add a trusted publisher for GitHub Actions:

   | Field                | Value              |
   | -------------------- | ------------------ |
   | Organization or user | `manojkamedi`      |
   | Repository           | `linejudge`        |
   | Workflow filename    | `release.yml`      |
   | Environment          | leave empty        |
   | Allowed actions      | tick `npm publish` |

   Without that tick, npm accepts only staged releases, and the workflow fails.
4. **After the first automatic release worked**, open the same page and forbid publishing with tokens.

Details: <https://docs.npmjs.com/trusted-publishers>

## Every release

1. Set the version in every place, then commit:

   ```sh
   node scripts/version.mjs set 0.2.0
   npm install
   npm run build && npm run typecheck && npm run lint && npm test
   git commit -am "Release 0.2.0"
   git push
   ```

2. Wait until the CI run for that commit is green.
3. Tag it and push the tag:

   ```sh
   git tag v0.2.0
   git push origin v0.2.0
   ```

4. Watch the run on the Actions page. Then check `npx linejudge@0.2.0 --version`.

## When something goes wrong

- **The tag does not match.** The workflow stops before it publishes anything. Delete the tag, fix the
  version and tag again.
- **Only one package was published.** Run the failed job again. It skips what is already on npm.
- **A bad version is out.** Publish a fixed version. Then run `npm deprecate linejudge@0.2.0 "Use 0.2.1"`.
  A version number can never be used twice.

## Later

The VS Code Marketplace and Open VSX are added together with the extension. The GitHub Marketplace listing
of the action is called "Linejudge check", because an action cannot have the name of a GitHub user, and
[`linejudge`](https://github.com/linejudge) is one.
