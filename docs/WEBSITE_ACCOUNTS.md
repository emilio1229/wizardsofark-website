# Website accounts

Before deploying the password-account migration, set `AUTH_BOOTSTRAP_USERNAME` and `AUTH_BOOTSTRAP_PASSWORD` in the API runtime secret store. Use a unique username and a strong password of at least 12 characters. The API creates the initial administrator if there is no active administrator with a password. Once you have confirmed sign-in, remove both bootstrap variables. Startup leaves existing credentials in place.

Apply the Prisma migrations through the existing API startup script and deploy the API and frontend together. The migration ends existing sessions. Existing user rows and role assignments carry forward. A migrated user can sign in once an administrator sets a username and password for the account in **Site Admin → Users**. Set credentials on the original user row to preserve its event claims. Historical claims and audit records remain after an account is deleted.

Use **Create user** to add a username and password. **Generate password** creates a random password in the browser. Save or share it through your usual secure channel before closing the editor. The password field stays empty when editing an existing user. A password change signs that user out of all active sessions. Role assignment uses the existing roles and permissions. Administrative actions require the corresponding permissions. Public hunt submissions require no account.

Set `FRONTEND_URL` to the origin used by browsers. Use HTTPS in production and serve the web and API on the same site so the session cookie can be sent. If the API is behind a proxy, configure `TRUST_PROXY_HOPS` for the enforced proxy chain so rate limiting sees the client address. Discord remains the place to open reward tickets.
