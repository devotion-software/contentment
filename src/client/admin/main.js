// The dashboard (loaded by admin.html): the sign-in screens, or once signed in, the dashboard itself.
import { me } from './session.js';

if (me.user) await import('./app.js');
else await (await import('./signin.js')).signIn();
