# Releasing

Pushing a version tag publishes `linejudge-core` and `linejudge` to npm, the extension to the VS Code
Marketplace and Open VSX, and creates a GitHub release. The repository stores no passwords or tokens: each
registry trusts the workflow file itself.

## Once, before the first automatic release

Only the owner of the npm account can do these steps. Steps 1 to 3 are done: version 0.1.0 was published by hand.
Steps 4 and 5 come with the next release.

1. **Create an npm account** with two-factor sign-in: <https://www.npmjs.com/signup>. npm shows the email address of
   the account to everyone who looks at the package, so use one that may be public.
2. **Publish the first version by hand.** npm offers the trust setting only for packages that exist.

   ```sh
   npm ci
   npm view linejudge            # has to answer "not found"
   npm login
   npm publish --workspace linejudge-core
   npm publish --workspace linejudge
   ```

   Turn on two-factor sign-in before `npm login`. npm does not let a sign-in from before that publish. If yours is
   older, run `npm login` again.

   In Windows PowerShell, write `npm.cmd` and `npx.cmd` if `npm` and `npx` are blocked. That holds for this whole page.
   Do step 3 next. Then tag the same commit as in [every release](#every-release), step 3. The workflow skips npm, because
   the version is already there, and creates the GitHub release that the action needs.
3. **Create the GitHub environment `npm`**, before you push the first version tag. The npm job runs in it and waits there
   for your approval.

   The repository has to be public first: on the Free, Pro and Team plans, GitHub offers required reviewers
   [only for public repositories](https://docs.github.com/en/actions/reference/workflows-and-actions/deployments-and-environments).
   If the environment is missing when the workflow runs, GitHub creates one without any protection, and nothing waits.

   In the repository, open **Settings > Environments > New environment** and enter `npm`. Then:
   - Tick **Required reviewers** and add yourself.
   - Leave **Prevent self-review** off. You push the tag yourself, so otherwise nobody could approve.
   - Choose **Save protection rules**.
   - Under **Deployment branches and tags**, choose **Selected branches and tags**, then **Add deployment branch or tag
     rule**. Set **Ref type** to **Tag**, enter `v*` and choose **Add rule**. A branch rule with the same pattern does
     not let a tag through.
4. **Trust the release workflow.** Do this only when the next release is ready. The setting expires when no
   release succeeds within two days, and then you have to delete it and create it again. Open the settings of each package, for example
   <https://www.npmjs.com/package/linejudge/access>, and add a trusted publisher for GitHub Actions:

   | Field                | Value              |
   | -------------------- | ------------------ |
   | Organization or user | `manojkamedi`      |
   | Repository           | `linejudge`        |
   | Workflow filename    | `release.yml`      |
   | Environment          | `npm`              |
   | Allowed actions      | tick `npm publish` |

   Without that tick, npm accepts only staged releases, and the workflow fails. The environment has to be exactly the one
   in `release.yml`. With an empty field, npm would also trust a run that nobody approved.
5. **After the first automatic release worked**, open the same page and forbid publishing with tokens.

Details: <https://docs.npmjs.com/trusted-publishers>

## Once, for the extension

Only the owner can do these steps. Each registry has its own switch, and a release skips a registry whose switch is
off. The GitHub release always has the extension attached. For both registries, all steps are done and both switches
are on. Version 0.1.0 was uploaded to each by hand, as described below. The next release is the first that publishes
the extension by itself.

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
3. In **Settings > Access Tokens**, create a token and create the namespace:

   ```sh
   npx ovsx create-namespace manojkamedi -p <token>
   ```

4. **Publish the first version by hand.** Open VSX trusts a workflow only for an extension that exists. Download
   `linejudge.vsix` from the GitHub release, then:

   ```sh
   npx ovsx publish linejudge.vsix -p <token>
   ```

   Delete the token afterwards.
5. [Claim the namespace](https://github.com/eclipse/openvsx/wiki/Namespace-Access). Creating it does not make you its
   owner. The claim is a public issue that someone there has to grant, so it can take days.

   Until then, nobody else can see the extension, although `ovsx publish` reported success. Open VSX keeps it inactive,
   because the name also exists on the VS Code Marketplace. The state is on
   <https://open-vsx.org/user-settings/extensions>. Do not upload it again.
6. In <https://open-vsx.org/user-settings/trusted-publishers>, register the repository and `release.yml`.

Details: <https://github.com/eclipse/openvsx/wiki/Publishing-Extensions> and
<https://github.com/eclipse/openvsx/wiki/Trusted-Publishing>

**Switch it on**

In the GitHub repository, open **Settings > Secrets and variables > Actions > Variables** and add the one that is ready,
with the value `true`:

- `PUBLISH_EXTENSION` for the VS Code Marketplace
- `PUBLISH_OPEN_VSX` for Open VSX, only after step 6

**If the first release on the Marketplace has to be manual**

Download `linejudge.vsix` from the GitHub release. On the Marketplace page, choose **New extension**, then
**Visual Studio Code**, and upload it. The entry **Visual Studio** is for extensions of the IDE Visual Studio. It
answers this file with `Value cannot be null. Parameter name: v1`.

## Every release

1. On a branch such as `release/0.2.0`, write what is new at the top of `packages/vscode/CHANGELOG.md`, under a
   heading with the new version, such as `## 0.2.0`. The Marketplace shows that file. Then set the version in every
   place and commit. `npm test` fails when the newest entry of the changelog is empty or belongs to another version.

   `npm install` needs npm 11 or later. npm 10, which comes with Node 22, removes the `libc` lines from
   `package-lock.json`. On Node 22, run `npx npm@11 install` instead.

   ```sh
   git switch -c release/0.2.0
   node scripts/version.mjs set 0.2.0
   npm install
   npm run build
   npm run typecheck
   npm run lint
   npm test
   git commit -am "Release 0.2.0"
   git push -u origin release/0.2.0
   ```

   Open a pull request and merge it with a merge commit when all its CI jobs are green.

2. Wait until the CI run for the merge commit on `main` is green.
3. Tag that merge commit and push the tag. Name the commit: a checkout of the release branch or an old `main` would
   tag something else.

   ```sh
   git fetch origin
   git tag v0.2.0 <merge commit>
   git push origin v0.2.0
   ```

   A coding agent in a cloud session can push branches, but no tags: the push is refused with HTTP 403. From a phone,
   open a Codespace with <https://codespaces.new/manojkamedi/linejudge> and run this line there:

   ```sh
   git fetch && git tag v0.2.0 <merge commit> && git push origin v0.2.0
   ```

4. Open the run on the Actions page. When the npm job waits, choose **Review deployments**, tick `npm` and choose
   **Approve and deploy**. Then check `npx linejudge@0.2.0 --version` in a folder outside the repository. Inside it,
   npx uses the source package of the same name and never asks npm, so the result says nothing about the release.

## When something goes wrong

- **The tag does not match.** The workflow stops before it publishes anything. Delete the tag, fix the
  version in a new pull request and tag its merge commit.
- **The npm job fails at once.** It says
  `Tag "v0.2.0" is not allowed to deploy to npm due to environment protection rules`, because the environment `npm`
  has no rule of the type **Tag** for `v*`. Add one as in
  [step 3 of the first section](#once-before-the-first-automatic-release), then run the failed jobs again.
- **Only some of it was published.** Run the failed jobs again. Each one skips what is already there.
- **A bad version is out.** Publish a fixed version. Then run `npm deprecate linejudge@0.2.0 "Use 0.2.1"`.
  A version number can never be used twice.

## Later

The GitHub Marketplace listing of the action is called "Linejudge check", because an action cannot have the name of a GitHub user, and
[`linejudge`](https://github.com/linejudge) is one.
