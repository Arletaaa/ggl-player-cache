globalThis.__BUFFER_ROOM_CSS = String.raw`
:host { all:initial; display:block; position:absolute; inset:0; z-index:30; background:#000; }
:host(:popover-open) { position:fixed; inset:0; margin:0; padding:0; border:0; width:100vw; height:100dvh; }
video { display:block; width:100%; height:100%; object-fit:contain; }
button { position:absolute; top:12px; right:12px; display:grid; place-items:center;
  border:0; border-radius:6px; width:38px; height:38px; color:white; background:#000a;
  cursor:pointer; opacity:0; transition:opacity .15s; }
:host(:hover) button, button:focus-visible { opacity:1; }
@media(hover:none){button{opacity:1}}
`;
