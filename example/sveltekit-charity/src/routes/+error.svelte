<script>
  import { page } from '$app/state';
</script>

<svelte:head><title>{page.status === 404 ? 'Not found' : 'Something went wrong'} | Hollowmere Animal Rescue</title></svelte:head>

<div class="wrap page-head error">
  <span class="eyebrow">{page.status}</span>
  <h1>{page.status === 404 ? 'This page has wandered off' : 'Something went wrong'}</h1>
  <p class="lede">{page.error?.message}</p>
  <p><a class="button" href="/">Back to the home page</a></p>
</div>

<style>
  .error { padding-bottom: 120px; }
</style>
