// The shape PR 8548's GraphQL answer took, cut down: bot and marked comments
// beside a person's, and threads resolved and open.

const note = (login: string, typename: string, body: string, at = '2026-12-17T15:00:00Z') => ({
  author: { login, __typename: typename },
  createdAt: at,
  body,
  url: `https://github.com/BeyondTrust/pathfinder-agent/pull/8548#c-${login}-${body.length}`,
})

export const ANSWER = JSON.stringify({
  data: {
    repository: {
      pullRequest: {
        number: 8548,
        title: 'fix(agent): hide git -c credentials',
        url: 'https://github.com/BeyondTrust/pathfinder-agent/pull/8548',
        comments: {
          totalCount: 104,
          nodes: [
            note('github-actions', 'Bot', '<!-- pathfinder-preview-eligibility -->\n### Preview eligibility'),
            note('pthexton', 'User', '<!-- draft-loop -->\nConverted to draft before a push'),
            note('bcampbellbt', 'User', 'QA review of #8548.\n\n\n\nThree findings below.'),
          ],
        },
        reviewThreads: {
          totalCount: 2,
          nodes: [
            {
              isResolved: true,
              isOutdated: true,
              path: 'agent/libs/redaction/src/url_userinfo.rs',
              line: null,
              originalLine: 41,
              comments: {
                totalCount: 2,
                nodes: [note('copilot-pull-request-reviewer', 'Bot', 'Splitting on every comma'), note('pthexton', 'User', 'Fixed')],
              },
            },
            {
              isResolved: false,
              isOutdated: false,
              path: 'agent/libs/redaction/src/env_redaction.rs',
              line: 254,
              comments: { totalCount: 1, nodes: [note('bcampbellbt', 'User', 'Is this path covered on Linux?')] },
            },
          ],
        },
      },
    },
  },
})
