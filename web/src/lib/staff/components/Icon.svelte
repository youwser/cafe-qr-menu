<script lang="ts" module>
  // Line icons from the prototype and the warm staff redesign (24px grid).
  type El = readonly ['path' | 'rect' | 'circle', Record<string, string>];
  const ICONS = {
    plus: [['path', { d: 'M12 5v14M5 12h14' }]],
    minus: [['path', { d: 'M5 12h14' }]],
    close: [['path', { d: 'M6 6l12 12M18 6L6 18' }]],
    more: [['path', { d: 'M6 12h.01M12 12h.01M18 12h.01' }]],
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
    logout: [
      ['path', { d: 'M15 4h3a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2h-3' }],
      ['path', { d: 'M10 8l-4 4 4 4M6 12h10' }]
    ],
    receipt: [
      ['path', { d: 'M6 3h12v18l-3-2-3 2-3-2-3 2z' }],
      ['path', { d: 'M9 8h6M9 12h6' }]
    ],
    cup: [
      ['path', { d: 'M5 8h12v5a6 6 0 0 1-12 0z' }],
      ['path', { d: 'M17 9h1.5a2.5 2.5 0 0 1 0 5H17' }]
    ],
    back: [['path', { d: 'M15 5l-7 7 7 7' }]],
    speaker: [
      ['path', { d: 'M4 9.5h3.5L12 5.5v13l-4.5-4H4z' }],
      ['path', { d: 'M15.5 9a4 4 0 0 1 0 6' }],
      ['path', { d: 'M18 6.5a7.5 7.5 0 0 1 0 11' }]
    ],
    sun: [
      ['circle', { cx: '12', cy: '12', r: '4' }],
      [
        'path',
        {
          d: 'M12 2.5v2M12 19.5v2M2.5 12h2M19.5 12h2M5.3 5.3l1.4 1.4M17.3 17.3l1.4 1.4M5.3 18.7l1.4-1.4M17.3 6.7l1.4-1.4'
        }
      ]
    ],
    qr: [
      ['rect', { x: '4', y: '4', width: '6', height: '6', rx: '1' }],
      ['rect', { x: '14', y: '4', width: '6', height: '6', rx: '1' }],
      ['rect', { x: '4', y: '14', width: '6', height: '6', rx: '1' }],
      ['path', { d: 'M14 14h2v2h-2zM18 18h2v2h-2zM14 18v2M18 14h2' }]
    ],
    calendar: [
      ['rect', { x: '4', y: '5.5', width: '16', height: '14', rx: '2' }],
      ['path', { d: 'M4 10h16M8 3.5v4M16 3.5v4' }]
    ],
    eye: [
      ['path', { d: 'M2.5 12S6 5.5 12 5.5 21.5 12 21.5 12 18 18.5 12 18.5 2.5 12 2.5 12z' }],
      ['circle', { cx: '12', cy: '12', r: '3' }]
    ],
    star: [['path', { d: 'M12 3.8l2.5 5.1 5.6.8-4 3.9.9 5.6-5-2.6-5 2.6.9-5.6-4-3.9 5.6-.8z' }]],
    eyeOff: [
      ['path', { d: 'M2.5 12S6 5.5 12 5.5 21.5 12 21.5 12 18 18.5 12 18.5 2.5 12 2.5 12z' }],
      ['circle', { cx: '12', cy: '12', r: '3' }],
      ['path', { d: 'M4 4l16 16' }]
    ]
  } satisfies Record<string, readonly El[]>;
  export type IconName = keyof typeof ICONS;
</script>

<script lang="ts">
  let {
    name,
    size = 22,
    stroke = 1.5
  }: { name: IconName; size?: number; stroke?: number } = $props();
</script>

<svg
  width={size}
  height={size}
  viewBox="0 0 24 24"
  fill="none"
  stroke="currentColor"
  stroke-width={stroke}
  stroke-linecap="round"
  stroke-linejoin="round"
  aria-hidden="true"
  style="flex:none;display:block"
  >{#each ICONS[name] as [tag, attrs], i (i)}<svelte:element this={tag} {...attrs} />{/each}</svg
>
