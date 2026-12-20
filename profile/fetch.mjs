import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = dirname(fileURLToPath(import.meta.url));
const rootDir = resolve(__dirname, '..');
const configPath = resolve(__dirname, 'config.json');
const outputPath = resolve(__dirname, 'data', 'github.json');

const token = process.env.GITHUB_TOKEN?.trim();

if (!token) {
  console.log(
    'No GITHUB_TOKEN found in environment. Skipping live fetch; renderer will use existing profile/data/github.json or sample data.'
  );
  process.exit(0);
}

const config = JSON.parse(await readFile(configPath, 'utf8'));
const username = config.username;

if (!username) {
  console.error('Missing "username" in profile/config.json');
  process.exit(1);
}

const API_URL = 'https://api.github.com/graphql';

async function graphql(query, variables = {}) {
  const res = await fetch(API_URL, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json',
      'User-Agent': `${username}-profile-cards`,
    },
    body: JSON.stringify({ query, variables }),
  });

  if (!res.ok) {
    const text = await res.text();
    throw new Error(`GitHub GraphQL HTTP ${res.status}: ${text}`);
  }

  const json = await res.json();
  if (json.errors?.length) {
    throw new Error(`GitHub GraphQL error: ${json.errors.map((e) => e.message).join('; ')}`);
  }
  return json.data;
}

const PROFILE_QUERY = `
  query($login: String!) {
    user(login: $login) {
      login
      followers {
        totalCount
      }
      pullRequests(states: [OPEN, CLOSED, MERGED]) {
        totalCount
      }
      issues(states: [OPEN, CLOSED]) {
        totalCount
      }
      repositories(ownerAffiliations: OWNER, isFork: false) {
        totalCount
      }
      contributionsCollection {
        totalCommitContributions
        restrictedContributionsCount
        totalPullRequestContributions
        totalIssueContributions
        contributionCalendar {
          totalContributions
          weeks {
            contributionDays {
              date
              contributionCount
              contributionLevel
              weekday
            }
          }
        }
      }
    }
  }
`;

const REPOS_QUERY = `
  query($login: String!, $cursor: String) {
    user(login: $login) {
      repositories(
        first: 100
        after: $cursor
        ownerAffiliations: OWNER
        isFork: false
        orderBy: { field: UPDATED_AT, direction: DESC }
      ) {
        pageInfo {
          hasNextPage
          endCursor
        }
        nodes {
          name
          stargazerCount
          isPrivate
          languages(first: 10, orderBy: { field: SIZE, direction: DESC }) {
            edges {
              size
              node {
                name
                color
              }
            }
          }
        }
      }
    }
  }
`;

function computeStreaks(days) {
  let longest = { length: 0, start: null, end: null };
  let runLen = 0;
  let runStart = null;

  for (const day of days) {
    if (day.contributionCount > 0) {
      if (runLen === 0) runStart = day.date;
      runLen += 1;
      if (runLen > longest.length) {
        longest = { length: runLen, start: runStart, end: day.date };
      }
    } else {
      runLen = 0;
      runStart = null;
    }
  }

  // Current streak: count backwards from today (allow today to be 0 if yesterday > 0)
  let current = { length: 0, start: null, end: null };
  if (days.length > 0) {
    let idx = days.length - 1;
    if (days[idx].contributionCount === 0 && idx > 0 && days[idx - 1].contributionCount > 0) {
      idx -= 1;
    }
    const end = days[idx].date;
    let start = end;
    let len = 0;
    while (idx >= 0 && days[idx].contributionCount > 0) {
      start = days[idx].date;
      len += 1;
      idx -= 1;
    }
    if (len > 0) {
      current = { length: len, start, end };
    }
  }

  return { current, longest };
}

console.log(`Fetching GitHub data for "${username}"...`);

const profileData = await graphql(PROFILE_QUERY, { login: username });
const user = profileData.user;
if (!user) {
  throw new Error(`GitHub user "${username}" not found.`);
}

let stars = 0;
const languageSizes = new Map();
let cursor = null;
let hasNextPage = true;
const repoList = [];

while (hasNextPage) {
  const repoData = await graphql(REPOS_QUERY, { login: username, cursor });
  const repoConn = repoData.user.repositories;
  for (const repo of repoConn.nodes) {
    stars += repo.stargazerCount;
    repoList.push(repo.name);
    for (const edge of repo.languages.edges) {
      const name = edge.node.name;
      const prev = languageSizes.get(name) || { name, size: 0, color: edge.node.color || '#6E85A3' };
      prev.size += edge.size;
      languageSizes.set(name, prev);
    }
  }
  hasNextPage = repoConn.pageInfo.hasNextPage;
  cursor = repoConn.pageInfo.endCursor;
}

const totalBytes = [...languageSizes.values()].reduce((acc, item) => acc + item.size, 0);
const languages = [...languageSizes.values()]
  .sort((a, b) => b.size - a.size)
  .map((item) => ({
    name: item.name,
    size: item.size,
    color: item.color,
    percent: totalBytes > 0 ? (item.size / totalBytes) * 100 : 0,
  }));

const calendar = user.contributionsCollection.contributionCalendar;
const allDays = calendar.weeks.flatMap((w) => w.contributionDays);
const streaks = computeStreaks(allDays);

const commits =
  user.contributionsCollection.totalCommitContributions +
  user.contributionsCollection.restrictedContributionsCount;

const payload = {
  isSample: false,
  fetchedAt: new Date().toISOString(),
  username: user.login,
  stats: {
    commits,
    prs: user.pullRequests.totalCount,
    issues: user.issues.totalCount,
    stars,
    repos: user.repositories.totalCount,
    followers: user.followers.totalCount,
  },
  languages,
  calendar: {
    totalContributions: calendar.totalContributions,
    weeks: calendar.weeks,
  },
  streaks,
};

await mkdir(resolve(rootDir, 'profile', 'data'), { recursive: true });
await writeFile(outputPath, JSON.stringify(payload, null, 2) + '\n', 'utf8');

console.log(
  `Saved GitHub data to profile/data/github.json (${payload.stats.commits} commits, ${payload.stats.repos} repos, ${payload.calendar.totalContributions} contributions).`
);
