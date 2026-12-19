# Modelpin for Bitbucket (App A)

A Forge app for Bitbucket Cloud with two modules that read the same report:

- **Merge check, "Modelpin model check"** (`modelpin-merge-check`, on merge). It reads the pull request's head
  commit, then the `modelpin-check` Code Insights report on that commit, and fails unless Modelpin's check passed.
  Bitbucket stops the merge only when the check is marked Required, which needs the Premium plan.
- **Pull request card** (`modelpin-pr-card`): the same result on the pull request, with the first regressed
  scenario when there is one.

The decision and the card are pure functions in `src/domain` (`decide`, `cardView`), tested without Forge. Logs
carry the outcome and HTTP statuses only: no hashes, names or report text.

## Commands, in this folder

- Tests: `npm test`
- Lint: `forge lint`
- Deploy to development: `forge deploy -e development --non-interactive`
- Logs: `forge logs -e development -s 15m`
