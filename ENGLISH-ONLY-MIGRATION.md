# English-only build

This fork has been adjusted to use English for the application interface and Worker responses.

## What changed

- Frontend i18n now loads only the English translation bundle.
- Browser-language detection and the user-facing language selector have been removed.
- The API client always sends `Accept-Language: en`.
- Worker translations are fixed to English and no longer select a locale from request headers.
- OAuth email-binding prompts, backend errors, logs, date labels, editor locale, and permission labels use English.
- Non-English TinyMCE locale files have been removed.
- Chinese source comments and hardcoded interface strings have been removed or translated.
- Unicode escapes are used only where compatibility with legacy Chinese email subjects or existing database values is required. They do not place Chinese characters in source files.

## Existing D1 migration

The Worker setting version was increased from `308` to `309`. On the first request that detects the old KV settings version, the existing initialization flow runs the `v3_8DB` migration.

The migration:

- Renames the built-in permission labels to English while keeping their permission IDs and permission keys unchanged.
- Renames the built-in default role only when its ID, default flag, and old default name/description match the stock values.
- Translates the built-in default announcement only when it exactly matches the stock bilingual announcement.

The migration does not modify user IDs, account addresses, email records, attachments, OAuth provider records, OAuth-to-user links, or custom role labels and custom announcements.

## Deploy through GitHub Actions

1. Back up the existing Cloudflare D1 database before deploying any code change.
2. Apply these files to your own fork's `main` branch. Do not create a new repository unless that is intentional.
3. Commit and push the changes. The existing workflow watches `mail-vue/**` and `mail-worker/**`, so a push containing these changes triggers the deployment workflow.
4. Open the repository's **Actions** tab and verify that **Deploy cloud-mail to Cloudflare Workers** completes successfully.
5. After deployment, open the Cloud Mail website and refresh it. The first request using the new Worker should update the cached setting version and run the English-label migration.
6. Check the Login page, Google/GitHub OAuth binding dialog, System Settings, Roles, Users, dates, and API error messages.

GitHub Actions repository secrets and Cloudflare resources are configured outside the source archive. Replacing source files in your local clone does not remove those secrets.

## Notes

- Email bodies, received messages, sender names, user-entered announcements, and other user-controlled content are not translated. They are data, not application interface strings.
- The source tree has been scanned for CJK ideographs; none remain as literal characters in the text files.
- A full dependency installation and Vite/Wrangler production build must be verified by GitHub Actions, because package installation from the npm registry was unavailable in the editing environment.
