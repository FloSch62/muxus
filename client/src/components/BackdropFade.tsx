import { forwardRef, useEffect, useState } from 'react';
import Fade, { type FadeProps } from '@mui/material/Fade';
import { createTitleBarDimmer } from '../titlebar-overlay.js';

type BackdropFadeProps = FadeProps & { ownerState?: { invisible?: boolean } };

/** MUI's backdrop fade, taking the native window buttons along with it. */
export const BackdropFade = forwardRef<unknown, BackdropFadeProps>(function BackdropFade(props, ref) {
  // Menus and selects have a backdrop as well, one that only catches clicks.
  return props.ownerState?.invisible ? <Fade {...props} ref={ref} /> : <DimmingFade {...props} ref={ref} />;
});

const DimmingFade = forwardRef<unknown, BackdropFadeProps>(function DimmingFade(
  { onEnter, onEntered, onExit, onExited, ...props },
  ref,
) {
  const [dimmer] = useState(createTitleBarDimmer);
  // A dialog can be taken away without fading out.
  useEffect(() => () => dimmer.release(), [dimmer]);
  return (
    <Fade
      {...props}
      ref={ref}
      onEnter={(node, isAppearing) => {
        onEnter?.(node, isAppearing);
        dimmer.follow(node);
      }}
      onEntered={(node, isAppearing) => {
        dimmer.settle();
        onEntered?.(node, isAppearing);
      }}
      onExit={(node) => {
        onExit?.(node);
        dimmer.follow(node);
      }}
      onExited={(node) => {
        dimmer.release();
        onExited?.(node);
      }}
    />
  );
});
