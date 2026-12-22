import { useState } from 'react';
import Box from '@mui/material/Box';
import FormControlLabel from '@mui/material/FormControlLabel';
import Stack from '@mui/material/Stack';
import Switch from '@mui/material/Switch';
import TextField from '@mui/material/TextField';
import Typography from '@mui/material/Typography';
import AltRouteIcon from '@mui/icons-material/AltRoute';
import PublicOutlinedIcon from '@mui/icons-material/PublicOutlined';
import { useProfileEditor, type ProfileEditorProps } from './host-editor/useProfileEditor.js';
import { ProfileMetadataFields } from './host-editor/ProfileMetadataFields.js';
import { EditorShell, type EditorSectionDef } from './host-editor/EditorShell.js';
import { SshGatewayRouteField } from './host-editor/SshGatewayRouteField.js';
import { useWebBrowsers, webBrowserOffer, webTabsAvailable } from '../web-hosts.js';
import {
  normalizeWebUrl,
  webDraftMetadataPatch,
  webDraftProblem,
  webDraftToInput,
  type WebHostDraft,
} from './host-editor/web-draft.js';

/** "Open in Chrome" → "Chrome"; a browser that is not a known one is "your browser". */
function browserName(label: string | undefined): string {
  const name = label?.replace(/^Open in /, '');
  return name && name !== 'browser' ? name : 'your browser';
}
type Section = 'general' | 'route';

/** Editor for a saved web page, in the same shell as every other host kind. */
export function WebHostEditorContent({
  state,
  draft,
  setDraft,
  onCancel,
}: ProfileEditorProps<WebHostDraft>) {
  const [section, setSection] = useState<Section>('general');
  const { existing, shell, set } = useProfileEditor({
    state,
    kind: 'web',
    draft,
    setDraft,
    onCancel,
    problem: webDraftProblem(draft),
    toInput: (id) => webDraftToInput(draft, id),
    metadata: webDraftMetadataPatch,
  });

  // Only the desktop app has a choice: elsewhere every page opens in the browser.
  const tabs = webTabsAvailable();
  const browsers = useWebBrowsers(tabs ? (existing?.id ?? 'new-page') : undefined);
  const browser = webBrowserOffer(draft, browsers);
  const sections: EditorSectionDef<Section>[] = [
    { value: 'general', label: 'General', icon: <PublicOutlinedIcon fontSize="small" /> },
    {
      value: 'route',
      label: 'Connection route',
      icon: <AltRouteIcon fontSize="small" />,
      count: draft.sshGateway ? 1 + draft.sshGatewayFallbacks.filter((gateway) => gateway.target).length : undefined,
    },
  ];

  return (
    <EditorShell
      {...shell}
      sections={sections}
      section={section}
      onSection={setSection}
    >
      {section === 'general' && (
        <Stack spacing={2}>
          <TextField
            fullWidth
            required
            // oxlint-disable-next-line jsx-a11y/no-autofocus -- A new page is filled in from the top.
            autoFocus={state.mode === 'new'}
            label="Name"
            placeholder="Grafana"
            helperText="How this page appears in the host list"
            value={draft.name}
            onChange={(event) => set({ name: event.target.value })}
          />
          <TextField
            fullWidth
            required
            label="Address"
            placeholder="https://grafana.internal:3000"
            helperText={
              draft.sshGateway
                ? `Opened through ${draft.sshGateway.target}: names and addresses resolve on its side.`
                : 'http:// is added when no scheme is given.'
            }
            value={draft.url}
            onChange={(event) => set({ url: event.target.value })}
            onBlur={() => set({ url: normalizeWebUrl(draft.url) })}
          />
          <ProfileMetadataFields kind="web" draft={draft} set={set} example="Monitoring/EU" />
          {tabs ? (
            <FormControlLabel
              control={
                <Switch
                  checked={draft.openInBrowser}
                  onChange={(event) => set({ openInBrowser: event.target.checked })}
                />
              }
              label={
                <Stack spacing={0}>
                  <Typography variant="body2">Open in the browser instead of a tab</Typography>
                  <Typography variant="caption" color="textSecondary">
                    {draft.openInBrowser && browsers && !browser
                      ? 'No browser on this computer can open a page through a gateway, so it opens in a tab here.'
                      : `Opening the page starts ${browserName(browser?.label)}. It still opens in Muxus when you drag it into a pane or choose Open in tab in its menu.`}
                  </Typography>
                </Stack>
              }
            />
          ) : null}
        </Stack>
      )}
      {section === 'route' && (
        <Stack spacing={2}>
          <Box>
            <Typography variant="subtitle2" sx={{ fontWeight: 700 }}>
              SSH gateway (SOCKS5)
            </Typography>
            <Typography variant="body2" color="textSecondary">
              Open the page through an SSH host, like <code>ssh -D</code>: Muxus starts a SOCKS5 proxy on the
              gateway and the page uses it for every request, name lookups included. Internal names, HTTPS and
              links to other internal hosts work as they would on the gateway.
            </Typography>
          </Box>
          <SshGatewayRouteField
            gateway={draft.sshGateway}
            fallbacks={draft.sshGatewayFallbacks}
            onChange={set}
          />
          {draft.sshGateway ? (
            <FormControlLabel
              control={
                <Switch checked={draft.directFirst} onChange={(event) => set({ directFirst: event.target.checked })} />
              }
              label={
                <Stack spacing={0}>
                  <Typography variant="body2">Try a direct connection first</Typography>
                  <Typography variant="caption" color="textSecondary">
                    Use the gateways only when the address does not answer from this computer. Leave this off when
                    the same address could be another device on the network you are on.
                  </Typography>
                </Stack>
              }
            />
          ) : null}
        </Stack>
      )}
    </EditorShell>
  );
}
