import Button from '@mui/material/Button';
import { useUiStore } from '../../state/ui.js';

/** Where there are no hosts yet: the way to bring them over from another client. */
export function ImportSessionsButton() {
  const openSettings = useUiStore((state) => state.openSettings);
  return (
    <Button
      size="small"
      sx={{ color: 'text.secondary' }}
      onClick={() => openSettings({ section: 'data', item: 'Import from other clients' })}
    >
      Import sessions…
    </Button>
  );
}
