// Every built-in screen of the dashboard, in menu order; collections are added to it in app.js.
import { contentViews } from './content-views.js';
import { mediaViews } from './media.js';
import { reviewViews } from './review-views.js';
import { binViews } from './bin.js';
import { settingsViews } from './settings.js';
import { peopleViews } from './people.js';
import { blockViews } from './blocks.js';

export const views = { ...contentViews, ...blockViews, ...mediaViews, ...reviewViews, ...settingsViews, ...peopleViews, ...binViews };
