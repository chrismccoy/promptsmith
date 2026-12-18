# Promptsmith

Paste a system prompt, an agent instruction, or a prompt template, and get a structured quality evaluation: one overall score out of ten, a letter grade, a skill level, and eight scored dimensions, each with quoted evidence, the reasoning behind the score, and one concrete improvement.

# Features

- **The public site**

  - A front page anyone can reach without an account, in clay, at `/`; the signed-in editor lives one step inside at `/review`
  - A visitor with a session asking for `/` is redirected to the editor, so one URL always means one thing
  - The front page's box is real: paste a prompt with no account and press the button
  - That prompt is held server-side under an opaque token in an httpOnly cookie, and is waiting in the editor after signing in - by registering or by logging in
  - Nothing of the prompt ever appears in a URL, and the cookie carries only the token
  - Held once: the editor claims it and the row is deleted, so a shared computer never hands one visitor's draft to the next, and an editor emptied on purpose is not refilled
  - A hold expires after an hour, and expired ones are swept
  - `/start` replaces the sign-in redirect: it shows the held prompt, says what happens next, and leads with creating an account - signing in is the quiet second option
  - `/start` has a second version for a visitor with nothing held, which explains the product rather than reading like an error
  - A deep link interrupted by no session is remembered across registering as well as signing in: the destination follows the visitor from the sign-in page to the signup form and survives a refused form, and anything that is not a local path is discarded
  - A pricing page whose plans are data with prices in integer cents, and a credit allowance beside each price. A paid plan becomes a checkout button for somebody signed in where this deployment is selling; otherwise it is a link to sign up, which is what the whole page was before payments existed
  - What that page says is stored in the database and edited from the admin, not shipped in git; see Page content
  - A help page and a questions page, both reachable without an account: help covers uploading, revisions, sharing and what an evaluation contains; questions covers billing, privacy and what happens when an evaluation fails
  - Sign in, register, set-password and not-found wear the public shell: the same header, nav and footer, so arriving at sign-in from the front page does not look like leaving the site
  - A contact form, the one place somebody with no account causes a message to be sent
  - It exists only when an operator address is configured; without one the route is not there at all, because a form that collects a question and drops it is worse than a page that says so
  - The visitor's address goes in the body and in no header: not as the sender, not as a reply-to, so the form cannot be turned into a relay
  - Carriage returns and newlines are stripped from the address and the subject before anything looks at them, which is what makes a header-injection attempt inert rather than merely refused
  - Every field is capped and an oversized one is refused rather than truncated, and a refusal hands back what was typed
  - Its own rate limit, with its own setting: a public form is a spam surface, not a provider-budget surface, so it does not share the evaluation ceiling. The refusal says how many seconds are left
  - Public pages ask to be indexed; every page behind a session is `noindex`, and that is the default a page gets by saying nothing

- **Prompt review**

  - Paste a prompt, drop a file on the page, or upload one
  - Accepts plain-text formats: `.txt`, `.md`, `.mdx`, `.prompt`, `.json`, `.yaml`, `.toml`, `.xml`, `.csv`, `.log`, `.tpl`, `.jinja`, `.j2`
  - Live character count against the configured limit, with the submit button disabled past it
  - Submit with Ctrl/Cmd+Enter from the editor
  - Load an example prompt to try it without writing one
  - Progress captions and elapsed time while the review runs
  - The submitted prompt is sent as inert data between markers; instructions inside it are reported, never followed

- **What a review returns**

  - An overall score out of ten, a letter grade A-F, and a level: Novice, Intermediate, Advanced or Expert
  - Eight scored dimensions: Structure & Decomposition, Constraint Design, Input Handling & Adversarial Robustness, Output Contract, Scale Coherence, Example / Verification Strategy, Failure Mode Coverage, Efficiency & Cognitive Load
  - Every dimension carries a score, a level, quoted evidence from the prompt, an explanation, and an improvement
  - A dimension the prompt cannot be judged on is marked N/A rather than scored
  - Strengths, each with the evidence and why it holds
  - Risks, each with the failure scenario it leads to
  - Structural risks, including reported prompt-injection attempts
  - One top improvement, written out before and after
  - A bar chart of the eight dimensions, and a gauge for the overall score
  - The grade is computed server-side; a model that disagrees with its own score is normalised and the disagreement logged
  - An out-of-range score is clamped rather than failing the request
  - Every response is held to a published contract before it leaves the server

- **History and the trash**

  - Every review you run is stored and listed, newest first
  - Paginated, with the rows-per-page an administrator can change
  - Search the prompt text; a term containing `%` or `_` is matched literally
  - Filter by grade, by level, or by both - the bands differ, so the two compose
  - The search survives paging, and the pager counts only what matched
  - Filters live in the path, not a query string: `/history/search/role/grade/B/page/2`, in a fixed order so one set of criteria has one address. A form can only make a query string, so that shape is answered with a redirect to the path, and a path that is not one is a 404 rather than a listing of everything
  - The review flow has its own listing in clay at `/review/history`, so seeing the evaluation you just ran is not a change of design system mid-task. The dashboard keeps its own, with search and filters
  - The rail beside it carries the account's average across everything it has evaluated: the needle on the same gauge a single report uses, the level it falls in, and how many reviews it is an average of
  - With nothing scored yet the gauge walks the four levels instead of sitting blank, which is what the editor does while it waits, and for the same reason: an empty dial teaches nobody what the dial is for. An account whose reviews are all in the trash sees that too, because an average over nothing is not a score of zero
  - Both hold on `/redeem` as well, which wears the same rail and is reached from the credit chip inside it
  - Deleting asks first and says it can be undone; the trash's own permanent deletion asks again and says it cannot
  - A report opens in its own tab from the dashboard listings, so reading one does not cost you your place
  - An empty result distinguishes "nothing yet" from "nothing matched"
  - Delete a review to a per-user trash; restore it, or delete it permanently
  - Nothing expires or is swept automatically
  - Permanent deletion takes a confirmation page, not a browser dialog
  - A trashed review is hidden from its owner too: its permalink, downloads and share link all answer 404
  - Deleting a review does not refund the credit it cost

- **Dashboard submission**

  - Submit a prompt from the dashboard and get one URL that becomes the result link when it finishes
  - The work outlives the request: a reload does not submit twice, a gateway timeout does not lose it, and closing the tab does not throw it away
  - The waiting page comes back on its own with a meta refresh, and stops the moment there is nothing left to wait for - no script, so it works with JavaScript off
  - A saved prompt can be submitted by id alone; the server reads the body, so the library select needs no JavaScript either
  - Credits are reserved with the row and settled or refunded with the outcome - never one without the other
  - A submission interrupted by a restart is failed and refunded at the next boot, once, and says so on its own page
  - Submissions are owner-only, addressed by an opaque id; an unknown id and someone else's answer identically, administrators included
  - A listing of everything this account has submitted, so work left behind by a closed tab can be found again
  - Submitting from the dashboard is capped by the same ceiling and window as the API, because moving work off the request thread does not make it free - but on its own counter, so a browser tab and a script do not divide one budget between them
  - The dashboard counts accounts rather than addresses: an office behind one address does not have its colleagues refusing each other, and one person on five addresses does not get five budgets
  - A refused submission keeps the typed prompt, says how many seconds are left, and - alone among the notices here - does not take itself off the page, because it reports a condition that outlasts reading it
  - Two evaluations run at a time; the rest wait their turn rather than opening a provider call each

- **Revisions**

  - Revise a review: the editor opens with its prompt, and the result records what it came from
  - The overall score against the previous version, stated as a number and as a word
  - Per-dimension movement; a dimension that became scoreable says so rather than inventing a difference
  - The line of versions that led here, oldest first, with the one you are on marked
  - A review can be revised more than once; each revision has its own straight line back to the root
  - Permanently deleting a version leaves its revisions alone - they become ordinary reviews
  - A trashed version stays in the line, marked and unlinked, and comes back on restore
  - A revision costs a credit, like any other evaluation
  - A chain belongs to one account: an administrator may read a member's review and still may not revise it
  - A shared link never exposes the chain

- **Prompt library**

  - Save a prompt with a name; edit or remove it later
  - Free and unmetered: no credit cost, no cap, and it all works at a zero balance
  - A short draft saves even though it is too short to submit - a library is where a prompt is built up
  - A prompt too long to submit is refused, in the same words the analyser uses
  - Nobody sees anyone else's, administrators included: reading a member's reviews is auditing, reading their drafts is not
  - Each entry shows how many reviews were made from it, and links them
  - Deleting a saved prompt leaves those reviews alone - they keep their own copy of the text
  - Saved prompts are offered in a select on both submit pages; on the review page choosing one fills the editor, and on the dashboard page the id alone is posted and the server reads the body - so that one works with scripting off
  - The page carries names only - a body is fetched when you pick it, so a page load is not the whole library
  - A submission from the library records which entry it came from, even if you edited the text first
  - A revision does not inherit that link; the chain tells that story instead

- **Sharing and export**

  - A permalink for every review, reachable and reloadable
  - Mint a share link anyone can open without signing in
  - The share control states plainly that the link exposes the prompt, not just the score
  - Revoke a link; it stops working immediately and never works again
  - Sharing again after revoking mints a different link
  - A shared page carries no owner email, no balance and no navigation, and asks not to be indexed
  - Trashing a review revokes its share link; restoring does not bring it back
  - Download a review as JSON or as Markdown
  - Markdown output fences the prompt, growing the fence when the prompt contains one
  - A print stylesheet: shadows off, chrome hidden, cards flattened
  - Share links are built from a configured public URL when one is set

- **Your dashboard**

  - Every account has one, at `/dashboard`: the balance and what it has done, evaluations and what is in the trash, the library's size, the average score and when it was last added to, the five most recent evaluations, and a door to every page the rail can reach
  - Those doors are read from the rail's own configuration, so a page added there appears here and the two cannot drift
  - The site's own overview is a separate thing, at `/admin`, and is called "Site overview" so the word dashboard means one page
  - Reached from everywhere: the dashboard rail, the clay rail in the review flow, and the public header once you are signed in

- **Accounts and sessions**

  - Email and password sign-in, with scrypt hashing and no native dependency
  - Opaque session tokens stored server-side; revoking one means deleting its row
  - Sessions expire, and expiry is enforced in the query rather than checked afterwards
  - Sign-in attempts are rate limited, keyed on email and address together, with the ceiling and window set by an administrator
  - An unknown email and a wrong password fail identically, in the same time
  - Change your own password, which signs out every other browser and keeps the one you are using
  - Public registration, off by default and answered with 404 rather than a disabled form
  - Registration grants a configurable number of starting credits

- **Credits**

  - One credit per evaluation
  - Reserve-then-settle: the balance check and the debit happen in one transaction, so two requests cannot spend the same credit
  - A provider failure refunds the credit, leaving both the debit and its reversal on the record
  - Running out answers 402, and the submit button is disabled before you can reach that state
  - The balance is shown in the sidebar and kept in step after each evaluation
  - An append-only ledger: every grant, spend, refund and correction is a row, and the balance is their sum
  - Administrators pay for their own evaluations; there is no exemption
  - Token counts and the model used are recorded per evaluation; absent usage is recorded as unknown, not zero

- **Gift codes**

  - An administrator creates a code that grants credits; a signed-in user redeems it
  - Redeemable from the review flow or from the account's credits page
  - One account may redeem a given code once, enforced by the database rather than by a check
  - A limit of one, a specified number, or unlimited - counting accounts, never redemptions
  - An expiry date, and a switch to turn a code off without deleting it
  - Unknown, expired, disabled and exhausted codes answer identically, so a guesser learns nothing
  - Being told you already redeemed a code is the one exception, because it is your own history
  - Attempts are rate limited per account, because a code you can say out loud can be guessed
  - A code is deletable only until somebody uses it; after that it can be switched off
  - Editing a code changes its terms and never its text, and never a past redemption
  - The administrator's list shows every code, how many accounts used it, and which
  - Each code has its own page: its terms, who redeemed it, and its actions - Delete appears only while it is still deletable, replaced by the reason when it is not
  - Credits arrive through the ledger under a `gift` reason, so every balance and total accounts for them
  - The account's credits page shows its own ledger - what arrived, what was spent, and why

- **Email**

  - Invites and password resets are sent, not copied out of a table by hand
  - Configurable SMTP, including a local relay on `127.0.0.1:25`; everything in `.env`, nothing in the settings table, because an SMTP password is a secret and the settings table is written by a web form
  - Off by default: a deployment starts silent and is switched on deliberately
  - A send can never fail a request. A refused relay is a logged line, the account is still created, and its link is still on the page - mail is a copy of the truth, never the truth
  - Recipients are read from storage by account id; no handler accepts an address from a request
  - Links are built from `PUBLIC_URL`, and nothing is sent without it: a reset mail pointing at localhost is worse than no mail
  - Every message carries a plain-text part and an escaped HTML part
  - The settings page reports the configured transport and offers no way to change it

- **Investigations**

  - An administrator can open a bounded grant to read one account's prompt library and submissions, from that account's own page
  - Not a lock, and the app says so on the page: an administrator has the database file, so what this records is that looking was deliberate and that a reason was stated
  - Two fields, because one cannot serve two audiences - a category from a closed set, which the account is shown, and a free-text note for the operator's record, which it never is
  - A note written knowing its subject will read it stops being honest, which is why the note is private and the category is not
  - It expires on its own, in 24 hours, with no close button - a mechanism that needs remembering to close will be left open
  - The account is told after the window shuts, on its own account page: telling them during it warns the person best placed to destroy the evidence, and never telling them is surveillance
  - Read-only. Every write route refuses a grant, and no page under one offers a button that would be refused
  - Every page read under a grant carries a notice naming whose work it is and saying they will be told - and that notice does not fade, because it reports what you are doing rather than what you just did
  - Without a grant an administrator sees byte for byte what a stranger sees, so neither page can be used to find out what exists
  - The record outlives the administrator who wrote it: deleting the account leaves the row with nobody named

- **Administration**

  - A dashboard of sitewide figures: accounts, credits issued, spent and outstanding, prompts submitted, stored, in trash, activity in the last seven days, and the average score
  - A users table showing, per account: registration date, role, balance, credits granted and used, prompts submitted, reviews stored and trashed, average score and last active
  - "Submitted" is counted from the ledger, so it stays true after a review is deleted
  - Search accounts by email
  - Each account has its own page carrying every action: the table lists and does not act, because a grant field, a balance field and five buttons per row pushed the figures off the side of the card
  - Grant credits to an account
  - Set an account's balance to any value, or zero it, recorded as an adjustment with a note rather than an edit
  - Balances cannot go below zero
  - A refusal is shown on the account it was about, not on a list the account has scrolled off
  - Create an account by email and role, with no password typed - a single-use invite link is minted instead
  - Issue a password reset link for an existing account
  - Somebody who has forgotten their password can ask for their own link from the sign-in page, when `allow_password_reset` is on
  - Never for an administrator account, whose mailbox would otherwise be the whole credential, and never while mail cannot send - the link is not shown and the page answers 404
  - Every address is answered identically, so the form cannot be asked who has an account here
  - Bounded by its own limiter rather than sign-in's, because somebody locked out is exactly who needs it
  - A reset or an accepted invite revokes every session that account had
  - Only one link is ever live per account; issuing a new one revokes the old
  - Links expire after a configurable number of days, work once, and cannot be told apart from an unknown link once used
  - Opening a link does not consume it, so a refresh cannot lock someone out
  - Delete an account, behind a confirmation page, removing everything it owns
  - The last administrator cannot be deleted
  - Bootstrap the first administrator from the command line

- **Maintenance**

  - Take the service down deliberately from the settings page, or with `npm run maintenance -- on`
  - Visitors get a 503 with `Retry-After` and the operator's own message, never a 200: the public pages ask to be indexed, and a 200 maintenance page is one a crawler will store and serve in place of the real page
  - Administrators are not stopped. They see the whole application with a banner saying it is on, carrying a one-press switch to turn it off
  - Sign-in stays open to everybody, so the operator can get in and a member does not meet a broken sign-in on top of an outage
  - A member who signs in during maintenance is told they are signed in, because otherwise the sequence reads as a failed password
  - The health check keeps answering and reports the maintenance, so an intentional outage does not page somebody at three in the morning
  - The maintenance page offers no navigation, because every link would lead to another 503
  - A command-line switch that needs no session, no cookie and no working sign-in, for the day one of those is what broke
  - Nobody is signed out, and turning it off restores everything without a restart

- **Page content**

  - Every word on the six public documents is edited from `/admin/content`: the front page, pricing, questions, help, contact, and the not-found page. A save is live on the next request, with no restart
  - Each editor is one part per screen rather than one long form, with links across the top. A page whose document fits one screen gets no strip
  - A save from one part writes the whole document: the fields the part does not show travel as hidden inputs, because a form submits only what it renders
  - Lists can be added to, removed from and reordered. Add, Remove and Move change the form and store nothing; only Save changes the page, and removal asks first and hands back the edits made before it asked
  - Reordering is buttons, not drag: the dashboard loads no client module beyond the one that dismisses a notice, and a link works with any of it off
  - Three kinds of list, and the difference is deliberate. The operator's lists (questions, help topics, billing questions, the scored dimensions) can be added to and reordered; "What comes back" can be reordered but not counted differently; the four levels can be neither, because they are the scale the analyser scores against and a page offering five would disagree with every report
  - Prices are typed in dollars and stored as whole cents. A box that does not hold a price is refused by name and the form comes back as it was typed, rather than being rounded or stored as nothing
  - The rules that used to be assertions over a frozen constant are validation a save cannot get past: whole cents, unique ids, exactly one highlighted plan, no empty list, no empty heading
  - Preview renders the page's own template from the values in the form and stores nothing
  - Every version is kept. `content_revisions` is append-only: a save records the version it replaced, with who saved it and an optional note, and deleting that administrator leaves the record standing with nobody named
  - Restoring writes forward rather than rewinding, so what was live is kept and a restore can be undone the same way it was made
  - The history summarises a version in terms of its own page: "8 dimensions, 4 levels, 3 boxes"
  - A row that is missing, unparseable, or no longer valid renders the shipped defaults, so no public page has a state in which it comes back empty
  - The not-found page reads its words through `res.locals`, set once per request, because `notFound(res)` is called from about fifty places that pass no locals
  - A plan is switched on or off from the editor. At most three are live at once, because that is what the pricing layout is built for, and the page's columns follow how many there are
  - Switching a plan off is not deleting it: it keeps its id, price and features in the document, so a price can be prepared, previewed and swapped in without ever being live half-finished
  - `/start` is the one public page still carrying its copy in code

- **Payments**

  - Subscribing is settled by a webhook, never by the browser coming back. Closing the tab on Stripe's confirmation page loses nothing: the credits are granted when Stripe reports the invoice paid, whenever that arrives
  - Card details never reach this server. Checkout and the card itself live on Stripe's own pages, and there is no column anywhere in this database for a number, a last four or a brand
  - The amount is built from the plan an administrator edits in `/admin/content`, not from a Stripe price catalogue and not from anything a person can type. One editing surface, so there is nothing that can disagree with the page a customer read
  - What a subscription was sold at is stored on it. Editing a price changes what new subscribers pay and nothing else, because a customer keeps what they agreed to
  - A mid-period upgrade grants only the difference, not a second full allowance, and a downgrade grants nothing rather than taking credits back. Stripe's billing reason is the only thing that tells a renewal from an upgrade, and that rule is written in one place
  - Every delivery is signature-verified against the bytes that were sent, and every effect runs in one transaction that begins by recording the event id. Stripe retries; a redelivery grants nothing twice and sends no second receipt
  - A receipt says the amount, the plan and the credits it bought. A failed charge says what to do about it and links to where the card is changed. Both switch off on their own with `MAIL_PAYMENTS`
  - Two switches, and they mean different things. `STRIPE_ENABLED` in `.env` decides whether any of this is mounted, and needs a restart because mounting is a boot-time question. "Take payments" in the settings decides whether anything is on sale, and does not
  - Taking payments off stops new subscriptions. It never stops the webhook: anyone already subscribed keeps renewing whatever an operator decides about new customers, and their invoices must keep granting credits or the money is taken for nothing
  - Subscribing is a form carrying a plan id and nothing else. No amount is ever posted from a page
  - Cancelling and changing a card both happen in Stripe's own Billing Portal, so there is one place to manage a subscription rather than two that can disagree. A cancelled plan says so, names the day it runs to, and keeps the credits already granted
  - An account billing page shows the plan, what it costs, when it renews, and every payment made, with the invoice PDF fetched from Stripe per click rather than stored. Another account's invoice and one that does not exist return the same 404, byte for byte
  - Credits can also be bought outside a plan, by an account with a subscription or without one, because credits never expire. The session asks Stripe to raise an invoice, which a one-time payment does not produce by itself, so a top-up carries a PDF like every other purchase
  - A member can move between plans without cancelling and starting again, and the direction decides everything. An upgrade starts straight away, is charged the difference for the rest of the period, and the extra credits arrive with that payment. A downgrade starts at the next renewal, charges nothing today, and the page names the date it lands on
  - A downgrade never takes credits back. They were bought for a period that was paid for, and the pricing page already promises unused credits roll over
  - An upgrade grants the difference between the two allowances, not a second full month. The invoice's billing reason is the only thing that tells a renewal from a mid-period change, and that rule is written in one place
  - Reached from a Billing tab in the account area and a Billing entry in the dashboard rail, both of which appear only where the routes are mounted
  - A member can ask for a refund on any payment inside ninety days that still has something left on it, giving a reason in their own words. The window is shorter than Stripe's own, so an approval never fails at the API because a decision took a week
  - An administrator decides it at `/admin/refunds`, badged with what is waiting. Approving refunds at Stripe, takes the credits back and mails the member; declining records why and mails them too. Both outcomes carry the name of whoever decided, because a refund with nobody's name on it is an accounting question that cannot be answered later
  - Taking the credits back can leave a balance below zero where they have already been spent, and that is deliberate: the alternative is returning money for work that was done and pretending the balance was never used. The page a member asks from says so before they ask
  - The refund is issued at Stripe by the approval, not by a visit to Stripe. One made there anyway is mirrored back, so the account page cannot go on offering a refund on money already returned
  - Refunds keep working while selling is switched off. Money going back is not a sale, and a switch that stopped it would trap somebody who is owed
  - A deployment with no keys offers none of it, and that is the default. The webhook is not a route that refuses, it is a route that does not exist, and neither is the rail link, the tab, or the button

- **Settings**

  - Open signups on or off
  - Starting credits for a new account
  - Longest prompt accepted
  - Rate-limit window and ceiling for evaluations
  - Sign-in attempts and window
  - How long an invite or reset link lasts
  - Which model performs the review, pressed from a row of buttons rather than typed: a model the form cannot offer is one an administrator cannot get back to
  - How hard the model is asked to think is not a setting: every value above medium ran past the provider client's own timeout, so the choice went away and medium stayed. It travels in `.env`, is sent explicitly rather than omitted, and is the same effort these models apply on their own
  - Rows per page in the listings
  - How many contact messages one address may send, and over what window
  - How many gift codes one account may try, and over what window
  - Maintenance mode, and what the maintenance page says
  - Whether payments are being taken, and which checkout implementation runs
  - A stored value wins; the environment seeds the default
  - Read per request, so a change takes effect without a restart
  - Saved whole or not at all - one invalid field changes nothing
  - Four screens rather than one column of nineteen fields: Access, Limits, Model and Service, each with its own Save. Links, not script, like the content editor and for the same reason
  - A closed set of values is a row of buttons, not a select: real radio inputs colouring their labels through the checked state, so the choice shows itself before the form is saved without the page carrying a line of script
  - A save from one tab still writes every setting: the fields it does not show travel as hidden inputs, and a switch that is off travels as nothing at all, because absence is what reads as off
  - A refusal comes back on the tab it was made from, carrying what was typed, and a save returns there too
  - A group that is not one of the four is a 404 rather than a quiet fall back to the first
  - The API key, database path, host, port and proxy setting are never settable from the web

- **Security and privacy**

  - Every page and endpoint requires a session except the public site (the front page, `/start`, pricing, help, questions and contact), plus the health check, the client config, sign-in, signup while it is open, a set-password link and a shared link. Two public routes accept a POST: the front page's box, which holds a prompt, and the contact form
  - A prompt held for a visitor with no account is addressed by a token in an httpOnly cookie, never by anything in a URL, and is destroyed the first time it is read
  - Reads are scoped to their owner. Administrators can read another account's reviews, and cannot read their prompt library or their submissions - a review is a record, a draft is unfinished thinking, and reading one is auditing where reading the other is not
  - That last rule has one exception, and it is opened deliberately: see Investigations
  - Anything that is not yours answers 404, never 403, so the endpoints cannot be used to find out what exists
  - An unknown id and someone else's id return identical status and body
  - Evaluations are rate limited: the API per address, because a script is what calls it, and the dashboard per account, because an account is what spends a credit. One setting governs both, and the windows are shared across processes
  - Counting accounts means a flood of new accounts is not slowed by this limiter. Public signup is off by default and every submission costs a credit the new account does not have, which is where that is actually stopped
  - A malformed identifier and an unknown one answer identically; saying which were well-formed would tell a caller which guesses to keep
  - Prompt text is escaped when embedded in a page, so a prompt containing a closing script tag cannot break out
  - Permalinks are opaque: a review is addressed by a random slug, so a URL never says how many reviews exist or invites the next one to be guessed
  - The internal key never leaves the server - not in a page, not in the API, not in a download
  - Download filenames are built from the permalink alone, never from anything the user wrote
  - The model identifier is never sent to the browser
  - The server binds loopback by default and warns when bound wider

- **Design**

  - Two design systems, and no page renders both - enforced by a test that reads both built stylesheets and refuses any page using a class the other system owns
  - A refused gift code takes itself off the page after a few seconds; a success, which names a new balance, stays
  - The note about pasted text being inert appears only where a prompt is pasted
  - Each administration area guards its own routes rather than relying on a neighbour's, proved by a test that mounts each one alone
  - Clay - tactile and extruded - for the review flow, where the score card and verdict colours carry meaning
  - Dashboard - flat, dense, status-bearing - for listings, settings and administration
  - A dark navigation rail with grouped links and live counts
  - The dashboard rail is defined as data rather than written into the template, so a link added once appears everywhere the rail does
  - The rail carries one way to submit a prompt, not two: reviewing is the front of the site, reached by the brand link
  - Self-hosted fonts and a vendored icon set; nothing is fetched from a third party

- **Reading and printing**

  - A way back to the top appears once a page has been scrolled, on the public pages and in the review flow
  - In-page links scroll rather than jump, and leave no hash behind, so copying the address gives the page rather than somebody else's scroll position
  - Printing a report opens everything the screen folds away: the prompt it was made from and the note under each of the eight dimensions. Two mechanisms, so neither a browser without `::details-content` nor one without scripting loses them
  - Both are enhancements: with scripting off the links still work as ordinary hash links and the button never appears

- **Operation**
  - Single SQLite file, with versioned migrations that run at startup
  - One SQLite file created at the current schema in a single statement; a database this build has no path from is refused by name at boot rather than booted
  - The migration ladder is empty by design, squashed before launch; the guard tests that require a frozen snapshot per step still stand for the first one
  - A migration that destroys rows reports what it destroyed, to an injected log rather than the dashboard
  - No build step beyond a stylesheet; no runtime dependency on a bundler
  - The browser loads one ES module per page and resolves the rest itself; nothing is hung on `window`
  - Two entry points, never both on a page: the editor's controller, and the smaller one that fills the rail's score card on the clay pages that have no editor. A test names both and refuses a third
  - `npm start` builds the stylesheets and runs the server
  - A demonstration database on demand: `npm run db:seed -- --fresh` fills an empty one with six accounts, two months of reviews across every grade and level, a revision chain, a trash, submissions in each state, gift codes, subscriptions, payments and an undecided refund. It refuses a database that already has accounts, and writes through the repositories and the real grading step rather than SQL of its own, so a seeded row is the shape the application writes
  - 1499 tests through `node --test`, with no test framework
