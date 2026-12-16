import { cms, headFor } from '#lib/server/cms.js';

const PER_PAGE = 9;

export async function load({ url }) {
  const pageNo = Math.max(1, Number.parseInt(url.searchParams.get('page') ?? '1', 10) || 1);
  const { items, total } = await cms.find('news', { limit: PER_PAGE, offset: (pageNo - 1) * PER_PAGE });
  return {
    head: await headFor(url, { title: 'News | Hollowmere Animal Rescue' }),
    news: items,
    pageNo,
    pages: Math.max(1, Math.ceil(total / PER_PAGE)),
  };
}
