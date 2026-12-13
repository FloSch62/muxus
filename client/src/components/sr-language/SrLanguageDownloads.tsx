import Box from '@mui/material/Box';
import Chip from '@mui/material/Chip';
import Typography from '@mui/material/Typography';
import { SR_LANGUAGES, SR_LANGUAGE_LABELS, type SrLanguageStatus } from '@muxus/shared';
import { useRemoveSrModels, useSrLanguageStatus } from '../../api/sr-language.js';

function serverText(status: SrLanguageStatus): string {
  if (!status.supported) return 'srpls has no build for this computer.';
  if (status.serverInstalled) return `srpls ${status.serverVersion} is downloaded.`;
  if (status.previousVersion) {
    return `srpls ${status.previousVersion} is downloaded: ${status.serverVersion} replaces it the next time an SR config opens.`;
  }
  return `srpls ${status.serverVersion} is not downloaded yet: the editor offers it when an SR config opens.`;
}

function megabytes(bytes: number): string {
  return `${Math.round(bytes / 1024 / 1024)} MB`;
}

/**
 * What checking SR configs keeps on this computer: the srpls program, the
 * YANG models of each release (removable), and the servers running now.
 */
export function SrLanguageDownloads() {
  const { data: status, isError } = useSrLanguageStatus();
  const remove = useRemoveSrModels();

  if (isError) {
    return (
      <Typography variant="body2" color="textSecondary">
        Could not read what is downloaded.
      </Typography>
    );
  }
  if (!status) {
    return (
      <Typography variant="body2" color="textSecondary">
        Reading…
      </Typography>
    );
  }
  const running = SR_LANGUAGES.flatMap((language) => {
    const server = status.running[language];
    if (!server) return [];
    const memory = server.memoryBytes ? `, ${megabytes(server.memoryBytes)} of memory` : '';
    return [`${SR_LANGUAGE_LABELS[language]} running${memory}`];
  });
  return (
    <Box sx={{ display: 'flex', flexDirection: 'column', gap: 1 }}>
      <Typography variant="body2" color="textSecondary">
        {serverText(status)}
        {running.length > 0 ? ` ${running.join('; ')}.` : ''}
      </Typography>
      {SR_LANGUAGES.map((language) => (
        <Box key={language} sx={{ display: 'flex', alignItems: 'center', flexWrap: 'wrap', gap: 0.75 }}>
          <Typography variant="body2" sx={{ minWidth: 72 }}>
            {SR_LANGUAGE_LABELS[language]}
          </Typography>
          {status.models[language].length === 0 ? (
            <Typography variant="body2" color="textSecondary">
              No models
            </Typography>
          ) : (
            status.models[language].map((model) => (
              <Chip
                key={model.version}
                size="small"
                label={`${model.version} · ${megabytes(model.bytes)}`}
                disabled={remove.isPending}
                onDelete={() => remove.mutate({ language, version: model.version })}
              />
            ))
          )}
        </Box>
      ))}
      <Typography variant="caption" color="textSecondary">
        Models are kept in {status.modelsDirectory}, which the Nokia SR VS Code extension uses too.
      </Typography>
    </Box>
  );
}
