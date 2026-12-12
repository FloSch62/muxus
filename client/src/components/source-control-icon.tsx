import SvgIcon, { type SvgIconProps } from '@mui/material/SvgIcon';

/** Two branches meeting, as editors mark source control. Drawn in outline to sit with the rail's other icons. */
export function SourceControlIcon(props: SvgIconProps) {
  return (
    <SvgIcon {...props}>
      <g fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round">
        <circle cx="6.5" cy="5.5" r="2.3" />
        <circle cx="6.5" cy="18.5" r="2.3" />
        <circle cx="17.5" cy="7.5" r="2.3" />
        <path d="M6.5 7.8v8.4" />
        <path d="M17.5 9.8c0 4.2-3.4 5.4-8 6.6" />
      </g>
    </SvgIcon>
  );
}
