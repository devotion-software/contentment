<!-- A collection item's picture, or a warm paw-print pattern (with an animal's outline, if given) when it has none. -->
<script>
  let { image, tone = 'moss', ratio = '4 / 3', animal = null, class: className = '' } = $props();
  const icon = $derived(animal ? `url('/animals/${animal.replace(' ', '-')}.svg'), ` : '');
</script>

{#if image?.src}
  <img class="item-image {className}" style:aspect-ratio={ratio} src={image.src} alt={image.alt ?? ''} loading="lazy" />
{:else}
  <div
    class="item-image placeholder {tone} {className}"
    class:with-icon={animal}
    style:aspect-ratio={ratio}
    style:background-image="{icon}url('/paws.svg'), linear-gradient(150deg, var(--a), var(--b))"
    aria-hidden="true"
  ></div>
{/if}

<style>
  .item-image {
    display: block;
    width: 100%;
    object-fit: cover;
    border-radius: var(--radius);
    background: var(--oat-deep);
  }
  .placeholder {
    background-size: 120px, cover;
    background-repeat: repeat, no-repeat;
  }
  .placeholder.with-icon {
    background-size: auto 58%, 120px, cover;
    background-position: center 70%, 0 0, center;
    background-repeat: no-repeat, repeat, no-repeat;
  }
  .moss { --a: #6f9a66; --b: #1f3b2d; }
  .clay { --a: #e08a5f; --b: #9c4426; }
  .honey { --a: #f1c873; --b: #c48a24; }
</style>
