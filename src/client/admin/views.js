// Every built-in screen of the dashboard, in menu order; collections are added to it in app.js. Screens most people
// open rarely load their code when first opened.
import { contentViews } from './content-views.js';
import { mediaViews } from './media.js';
import { reviewViews } from './review-views.js';

const later =
  (load, name) =>
  async (...args) =>
    (await load())[name](...args);
const blocks = () => import('./blocks.js').then((m) => m.blockViews);
const comments = () => import('./comments.js').then((m) => m.commentViews);
const settings = () => import('./settings.js').then((m) => m.settingsViews);
const people = () => import('./people.js').then((m) => m.peopleViews);
const bin = () => import('./bin.js').then((m) => m.binViews);

export const views = {
  ...contentViews,
  Blocks: later(blocks, 'Blocks'),
  ...mediaViews,
  Comments: later(comments, 'Comments'),
  ...reviewViews,
  Settings: later(settings, 'Settings'),
  Redirects: later(settings, 'Redirects'),
  Users: later(people, 'Users'),
  Account: later(people, 'Account'),
  Bin: later(bin, 'Bin'),
};
