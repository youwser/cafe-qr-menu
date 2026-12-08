<script lang="ts" module>
  // Line icons from the prototype (24px grid, 1.5 stroke).
  type El = readonly ['path' | 'rect' | 'circle', Record<string, string>];
  const ICONS = {
    plus: [['path', { d: 'M12 5v14M5 12h14' }]],
    minus: [['path', { d: 'M5 12h14' }]],
    close: [['path', { d: 'M6 6l12 12M18 6L6 18' }]],
    next: [['path', { d: 'M9 5l7 7-7 7' }]],
    check: [['path', { d: 'M5 12.5l4.5 4.5L19 7' }]],
    list: [['path', { d: 'M8 6h12M8 12h12M8 18h12M4 6v.01M4 12v.01M4 18v.01' }]],
    chart: [['path', { d: 'M4 20h16M7 16v-5M12 16V7M17 16v-8' }]],
    menu: [
      ['path', { d: 'M6 4h12v16H6z' }],
      ['path', { d: 'M9 8h6M9 12h6M9 16h3' }]
    ],
    bell: [
      ['path', { d: 'M6 16V11a6 6 0 0 1 12 0v5l1.5 2h-15z' }],
      ['path', { d: 'M10 20a2 2 0 0 0 4 0' }]
    ],
    cash: [
      ['rect', { x: '3', y: '7', width: '18', height: '10', rx: '1' }],
      ['circle', { cx: '12', cy: '12', r: '2.5' }],
      ['path', { d: 'M6 10v4M18 10v4' }]
    ],
    alert: [
      ['path', { d: 'M12 4l9 16H3z' }],
      ['path', { d: 'M12 10v4M12 17v.01' }]
    ],
    search: [
      ['circle', { cx: '11', cy: '11', r: '6.5' }],
      ['path', { d: 'M16 16l4 4' }]
    ],
    download: [['path', { d: 'M12 4v11M7 10l5 5 5-5M5 20h14' }]],
    undo: [
      ['path', { d: 'M9 7L4 12l5 5' }],
      ['path', { d: 'M4 12h10a6 6 0 0 1 0 12h-2' }]
    ],
    pause: [['path', { d: 'M9 6v12M15 6v12' }]],
    logout: [['path', { d: 'M14 5h5v14h-5M10 8l-4 4 4 4M6 12h10' }]]
  } satisfies Record<string, readonly El[]>;
  export type IconName = keyof typeof ICONS;
</script>

<script lang="ts">
  let { name, size = 22 }: { name: IconName; size?: number } = $props();
</script>

<svg
  width={size}
  height={size}
  viewBox="0 0 24 24"
  fill="none"
  stroke="currentColor"
  stroke-width="1.5"
  stroke-linecap="round"
  stroke-linejoin="round"
  aria-hidden="true"
  style="flex:none;display:block"
  >{#each ICONS[name] as [tag, attrs], i (i)}<svelte:element this={tag} {...attrs} />{/each}</svg
>
