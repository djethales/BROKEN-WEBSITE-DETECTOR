import { useState } from 'react';
import { Box, ButtonBase, ListItemText, Menu, MenuItem, Typography } from '@mui/material';
import UnfoldMoreRoundedIcon from '@mui/icons-material/UnfoldMoreRounded';
import type { SessionUser, UserOrganization } from './api';
import { roleLabel } from './presentation';

/** Organisation active ; devient un menu dès que la personne en a plusieurs. */
export function OrganizationSwitcher({
  user,
  organizations,
  disabled,
  onSwitch,
}: {
  user: SessionUser;
  organizations: UserOrganization[];
  disabled: boolean;
  onSwitch: (organizationId: string) => void;
}) {
  const [anchor, setAnchor] = useState<HTMLElement | null>(null);
  const content = (
    <>
      <Box className="organization-avatar">{user.organizationName.slice(0, 1).toUpperCase()}</Box>
      <Box className="organization-copy">
        <Typography variant="caption">ORGANISATION</Typography>
        <Typography variant="body2" fontWeight={700} noWrap>
          {user.organizationName}
        </Typography>
      </Box>
    </>
  );

  if (!organizations.some(({ id }) => id !== user.organizationId)) {
    return <Box className="organization-card">{content}</Box>;
  }

  return (
    <>
      <ButtonBase
        className="organization-card is-switchable"
        aria-label={`Changer d’organisation (actuelle : ${user.organizationName})`}
        aria-haspopup="menu"
        aria-expanded={Boolean(anchor)}
        title={user.organizationName}
        disabled={disabled}
        onClick={(event) => setAnchor(event.currentTarget)}
      >
        {content}
        <UnfoldMoreRoundedIcon className="organization-chevron" fontSize="small" />
      </ButtonBase>
      <Menu
        anchorEl={anchor}
        open={Boolean(anchor)}
        onClose={() => setAnchor(null)}
        anchorOrigin={{ vertical: 'top', horizontal: 'left' }}
        transformOrigin={{ vertical: 'bottom', horizontal: 'left' }}
        slotProps={{ paper: { sx: { maxHeight: 360, maxWidth: 320 } } }}
      >
        {organizations.map(({ id, name, role }) => (
          <MenuItem
            key={id}
            selected={id === user.organizationId}
            aria-current={id === user.organizationId ? 'true' : undefined}
            onClick={() => {
              setAnchor(null);
              if (id !== user.organizationId) {
                onSwitch(id);
              }
            }}
          >
            <ListItemText
              primary={name}
              secondary={roleLabel(role)}
              slotProps={{ primary: { noWrap: true } }}
            />
          </MenuItem>
        ))}
      </Menu>
    </>
  );
}
