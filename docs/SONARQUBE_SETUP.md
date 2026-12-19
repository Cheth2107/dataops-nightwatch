# SonarQube Cloud setup

1. Sign in to SonarQube Cloud with GitHub and select an organization for the public `Cheth2107/dataops-nightwatch` repository.
2. Import the repository. If SonarQube requests GitHub App access, grant access to this repository.
3. Record the project key, organization key, region and public project URL. Create the project during the hackathon. Confirm the event-required quality gate with the organizers if its selection is unclear.
4. Create an analysis token and store it in this repository's GitHub Actions secret named `SONAR_TOKEN`. Put the project and organization identifiers in Actions variables `SONAR_PROJECT_KEY` and `SONAR_ORGANIZATION`. Set `SONAR_HOST_URL` to the SonarQube Cloud instance URL as an Actions variable if using a regional endpoint. Copy only the nonsecret identifiers into issue or chat messages.
5. Use CI-based analysis for coverage and disable automatic analysis for this project when CI scanning is enabled. Node tests must produce `coverage/lcov.info` before the scanner starts.
6. Verify the main-branch analysis against the exact Git revision and preserve the quality gate result. For a remediation candidate, verify its own branch or pull request analysis and wait for a genuine check result.

Setup and gate verification are pending. This guide does not record a successful analysis.

To review an exact analyzed commit, set `SONAR_PROJECT_KEY` and optionally
`SONAR_READ_TOKEN` in the ignored local `.env`, then run
`npm run sonar:status -- --branch main --revision FULL_COMMIT_SHA`.
The reader first matches the current branch analysis to the requested revision
and then asks for that analysis ID's quality gate.

[SonarQube Cloud and GitHub](https://docs.sonarsource.com/sonarqube-cloud/discovering-sonarcloud/integration-with-devops-platforms/github) · [TypeScript test coverage](https://docs.sonarsource.com/sonarqube-cloud/analyzing-source-code/test-coverage/javascript-typescript-test-coverage) · [Event rules](https://www.wemakedevs.org/hackathons/nightshift/rules)
