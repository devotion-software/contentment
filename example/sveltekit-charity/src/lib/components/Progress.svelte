<!-- How far an appeal has got. -->
<script>
  import { money } from '#lib/format.js';

  let { raised = 0, goal = 0 } = $props();
  const share = $derived(goal > 0 ? Math.min(100, Math.round((raised / goal) * 100)) : 0);
</script>

{#if goal > 0}
  <div class="progress">
    <div class="bar" role="progressbar" aria-valuemin="0" aria-valuemax="100" aria-valuenow={share} aria-label="Raised so far">
      <span style:width="{share}%"></span>
    </div>
    <p><strong>{money(raised)}</strong> raised of {money(goal)} <span class="share">{share}%</span></p>
  </div>
{/if}

<style>
  .bar {
    height: 10px;
    border-radius: 99px;
    background: var(--sand-deep);
    overflow: hidden;
  }
  .bar span {
    display: block;
    height: 100%;
    border-radius: inherit;
    background: linear-gradient(90deg, var(--teal), var(--coral));
  }
  p {
    margin: 0.5rem 0 0;
    font-size: 0.92rem;
    color: var(--ink-soft);
  }
  strong { color: var(--ink); }
  .share { float: right; font-variant-numeric: tabular-nums; }
</style>
