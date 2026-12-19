# Releasing

Pushing a version tag publishes `linejudge-core` and `linejudge` to npm, the extension to the VS Code
Marketplace and Open VSX, and creates a GitHub release. The repository stores no passwords or tokens: each
registry trusts the workflow file itself.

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

## Once, for the extension

Only the owner can do these steps. Until they are done, a release skips both registries and only attaches the
extension to the GitHub release.

**VS Code Marketplace**

1. Open <https://marketplace.visualstudio.com/manage> and sign in with a Microsoft account.
2. Create the publisher with the ID `manojkamedi`. The ID can never be changed.
3. Open the publisher, select **Trusted Publishing**, expand **Create** and enter:

   | Field            | Value              |
   | ---------------- | ------------------ |
   | Policy name      | `Release workflow` |
   | Repository owner | `manojkamedi`      |
   | Repository       | `linejudge`        |
   | Workflow         | `release.yml`      |
   | Environment      | leave empty        |

Details: <https://code.visualstudio.com/api/working-with-extensions/publishing-extension>

**Open VSX**, which Cursor, Devin Desktop and others use

1. Create an Eclipse account at <https://accounts.eclipse.org/user/register>. Enter `manojkamedi` as the
   GitHub username.
2. Sign in to <https://open-vsx.org> with GitHub. In **Settings > Profile**, choose **Log in with Eclipse**, then
   read and sign the Publisher Agreement.
3. In **Settings > Access Tokens**, create a token. You need it once, to create the namespace:

   ```sh
   npx ovsx create-namespace manojkamedi -p <token>
   ```

   Delete the token afterwards.
4. In <https://open-vsx.org/user-settings/trusted-publishers>, register the repository and `release.yml`. Only an
   owner of the namespace can do this. If the page does not list it, first
   [claim the namespace](https://github.com/eclipse/openvsx/wiki/Namespace-Access).

Details: <https://github.com/eclipse/openvsx/wiki/Publishing-Extensions>

**Switch it on**

In the GitHub repository, open **Settings > Secrets and variables > Actions > Variables** and add
`PUBLISH_EXTENSION` with the value `true`.

**If a first release has to be manual**

Download `linejudge.vsix` from the GitHub release. On the Marketplace page, choose **New extension** and upload
it. For Open VSX, run `npx ovsx publish linejudge.vsix -p <token>`.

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
- **Only some of it was published.** Run the failed jobs again. Each one skips what is already there.
- **A bad version is out.** Publish a fixed version. Then run `npm deprecate linejudge@0.2.0 "Use 0.2.1"`.
  A version number can never be used twice.

## Later

The GitHub Marketplace listing of the action is called "Linejudge check", because an action cannot have the name of a GitHub user, and
[`linejudge`](https://github.com/linejudge) is one.
