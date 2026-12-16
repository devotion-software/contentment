<!--
  A form built on the dashboard's Forms screen: <Form slug="volunteer" />
  The server draws it (cms.formHtml, which escapes every value), so it works without JavaScript; the page script then
  sends it without leaving the page. Nothing shows until a form with that short name exists.
-->
<script>
  import { page } from '$app/state';

  let { slug, ...rest } = $props();
  const html = $derived(page.data.forms?.[slug] ?? '');
</script>

<div data-cms-form={slug} {...rest}>{@html html}</div>
