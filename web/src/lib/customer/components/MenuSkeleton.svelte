<script lang="ts">
  // Placeholder menu while the first menu loads (no cached menu yet): grey shapes where
  // the search pill, the Popular strip, the tabs and the first rows will be, with the
  // same outer sizes, so the real menu takes their place without anything jumping.
  // Static on purpose (no shimmer loop): nothing moves, with or without reduced motion.
  // Screen readers hear one "Loading…" status.
  import { t } from '#lib/i18n/index.svelte.ts';
</script>

<div class="skel" role="status" aria-busy="true" data-testid="menu-skeleton">
  <span class="sr-only">{t('app.loading')}</span>
  <div aria-hidden="true">
    <div class="search sk"></div>
    <div class="pop">
      <div class="bar bar--eyebrow sk"></div>
      <div class="cards">
        {#each [0, 1, 2] as i (i)}<div class="card sk"></div>{/each}
      </div>
    </div>
    <div class="tabs">
      {#each [5, 7, 3, 6] as w, i (i)}<div class="bar sk" style:width="{w}ch"></div>{/each}
    </div>
    <div class="sec">
      <div class="bar bar--title sk"></div>
      <ul>
        {#each [11, 8, 13, 9, 12, 10] as w, i (i)}
          <li class="row">
            <span class="tile sk"></span>
            <span class="txt">
              <span class="bar sk" style:width="{w}ch"></span>
              <span class="bar bar--sub sk"></span>
            </span>
            <span class="add sk"></span>
          </li>
        {/each}
      </ul>
    </div>
  </div>
</div>

<style>
  .sk {
    background: var(--line);
  }
  /* search pill: same box as SearchBox (.srow margin + 52 px pill) */
  .search {
    height: 52px;
    margin: 24px var(--gutter) 0;
    border-radius: var(--pill);
    background: var(--oat);
  }
  .pop {
    margin-top: 22px;
  }
  .bar {
    display: block;
    height: 0.8em;
    border-radius: 6px;
  }
  .bar--eyebrow {
    width: 6em;
    margin: 0 var(--gutter);
  }
  .cards {
    display: flex;
    gap: 12px;
    margin-top: 10px;
    padding: 2px var(--gutter) 4px;
    overflow: hidden;
  }
  .card {
    flex: none;
    width: 11.5rem;
    height: 10.25rem;
    border-radius: var(--radius);
    background: var(--oat);
  }
  .tabs {
    display: flex;
    gap: 28px;
    margin-top: 12px;
    padding: 18px var(--gutter) 22px;
    overflow: hidden;
  }
  .tabs .bar {
    flex: none;
    height: 0.9em;
  }
  .sec {
    padding: 40px var(--gutter) 0;
  }
  .bar--title {
    width: 5em;
    height: 1.1em;
    margin-bottom: 12px;
  }
  .row {
    display: flex;
    align-items: center;
    gap: 16px;
    padding: 12px 0;
    border-bottom: 1px solid var(--line);
    list-style: none;
  }
  .tile {
    flex: none;
    width: 46px;
    height: 46px;
    border-radius: var(--radius-sm);
    background: var(--oat);
  }
  .txt {
    flex: 1;
    min-width: 0;
    display: flex;
    flex-direction: column;
    gap: 8px;
  }
  .txt .bar {
    max-width: 100%;
  }
  .bar--sub {
    width: 70%;
    height: 0.65em;
    background: var(--oat);
  }
  .add {
    flex: none;
    width: 44px;
    height: 44px;
    border-radius: 50%;
    background: var(--oat);
  }
</style>
