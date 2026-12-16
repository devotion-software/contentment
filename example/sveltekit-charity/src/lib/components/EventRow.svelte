<script>
  import { badge } from '#lib/format.js';

  let { event } = $props();
  const d = $derived(badge(event.date));
</script>

<!-- Events are edited in the dashboard: data-cms-of and data-cms-id give editors an "Edit in dashboard" button here. -->
<article class="event" data-cms-of="events" data-cms-id={event.id}>
  <div class="date" aria-hidden="true"><span>{d.month}</span><strong>{d.day}</strong><span>{d.weekday}</span></div>
  <div class="info">
    {#if event.kind}<span class="tag">{event.kind}</span>{/if}
    <h3>{event.title}</h3>
    <p class="meta">{[event.time, event.place].filter(Boolean).join(' · ')}</p>
    {#if event.details}<div class="details">{@html event.details}</div>{/if}
  </div>
  {#if event.signup?.href}<a class="button ghost" href={event.signup.href}>{event.signup.text || 'Sign up'}</a>{/if}
</article>

<style>
  .event { display: grid; grid-template-columns: 76px 1fr auto; gap: 24px; align-items: start; padding: 24px 0; border-bottom: 1px solid var(--line); }
  .date { display: flex; flex-direction: column; align-items: center; background: var(--forest); color: #fff; border-radius: var(--radius); padding: 10px 0; font-size: 0.75rem; text-transform: uppercase; letter-spacing: 0.08em; }
  .date strong { font: 700 1.9rem/1.1 var(--serif); letter-spacing: 0; }
  h3 { margin: 0.4em 0 0.2em; }
  .meta { margin: 0; }
  .details { margin-top: 0.6em; color: var(--ink-soft); font-size: 0.95rem; }
  .details :global(p:last-child) { margin: 0; }
  @media (max-width: 640px) {
    .event { grid-template-columns: 64px 1fr; }
    .event .button { grid-column: 2; justify-self: start; }
  }
</style>
