import { useOutletContext } from 'react-router-dom';
import { useRefreshUser, useSwitchOrganization } from './AdminShell';
import { deletionApi, type SessionUser } from './api';
import { ConfirmDialog } from './ui';

interface DeletionDialogProps {
  onDone: (message: string) => void;
  onClose: () => void;
}

export function DeleteSiteDialog({
  site,
  onDone,
  onClose,
}: DeletionDialogProps & { site: { id: string; name: string } }) {
  return (
    <ConfirmDialog
      title="Supprimer ce site ?"
      confirmLabel="Supprimer définitivement"
      danger
      onConfirm={async () => {
        await deletionApi.deleteSite(site.id);
        onDone(`Le site « ${site.name} » a été supprimé.`);
      }}
      onClose={onClose}
    >
      Le site « {site.name} », ses pages, ses contrôles et ses incidents seront supprimés. Cette
      action est définitive. S’il vient de la source externe, il ne reviendra pas à la prochaine
      synchronisation.
    </ConfirmDialog>
  );
}

export function ClearSitesDialog({ onDone, onClose }: DeletionDialogProps) {
  const user = useOutletContext<SessionUser>();
  return (
    <ConfirmDialog
      title="Vider la liste des sites ?"
      confirmLabel="Supprimer tous les sites"
      danger
      onConfirm={async () => {
        await deletionApi.clearSites(user.organizationId);
        onDone('La liste des sites a été vidée.');
      }}
      onClose={onClose}
    >
      Tous les sites de « {user.organizationName} », même ceux masqués par un filtre, seront
      supprimés avec leurs contrôles et leurs incidents. Cette action est définitive. Les sites de
      la source externe déjà présents ne reviendront pas à la prochaine synchronisation.
    </ConfirmDialog>
  );
}

/** Historique d'un site, ou de toute l'organisation sans `site`. */
export function ClearHistoryDialog({
  site,
  onDone,
  onClose,
}: DeletionDialogProps & { site?: { id: string; name: string } }) {
  const user = useOutletContext<SessionUser>();
  return (
    <ConfirmDialog
      title={site ? 'Effacer l’historique de ce site ?' : 'Vider tout l’historique ?'}
      confirmLabel="Effacer l’historique"
      danger
      onConfirm={async () => {
        await (site
          ? deletionApi.clearSiteHistory(site.id)
          : deletionApi.clearHistory(user.organizationId));
        onDone('L’historique a été effacé.');
      }}
      onClose={onClose}
    >
      {site
        ? `Les contrôles et les incidents du site « ${site.name} » seront supprimés.`
        : `Les contrôles, les incidents et les exécutions terminées de tous les sites de « ${user.organizationName} » seront supprimés.`}{' '}
      Cette action est définitive. La surveillance continue : une panne toujours présente sera de
      nouveau signalée.
    </ConfirmDialog>
  );
}

export function ResetOrganizationDialog({ onDone, onClose }: DeletionDialogProps) {
  const user = useOutletContext<SessionUser>();
  return (
    <ConfirmDialog
      title="Réinitialiser l’organisation ?"
      confirmLabel="Tout réinitialiser"
      danger
      askPassword
      onConfirm={async (password) => {
        await deletionApi.resetOrganization(user.organizationId, password);
        onDone('Les données de l’organisation ont été réinitialisées.');
      }}
      onClose={onClose}
    >
      Les sites, les historiques, les règles, les jetons et les destinataires de
      « {user.organizationName} » seront supprimés, et les réglages reprendront leur valeur de départ. Cette action est définitive. Les membres sont conservés. Les sites de la source
      externe reviendront à la prochaine synchronisation.
    </ConfirmDialog>
  );
}

export function DeleteOrganizationDialog({ onClose }: { onClose: () => void }) {
  const user = useOutletContext<SessionUser>();
  const refreshUser = useRefreshUser();
  const switchOrganization = useSwitchOrganization();
  return (
    <ConfirmDialog
      title="Supprimer l’organisation ?"
      confirmLabel="Supprimer l’organisation"
      danger
      askPassword
      onConfirm={async (password) => {
        const next = await deletionApi.deleteOrganization(user.organizationId, password);
        // L'API a déjà déplacé la session ; ceci met à jour l'écran et les autres onglets.
        await switchOrganization(next.organizationId);
        refreshUser().catch(() => undefined);
      }}
      onClose={onClose}
    >
      L’organisation « {user.organizationName} », toutes ses données et les comptes de ses
      utilisateurs seront supprimés. Cette action est définitive. Une personne membre d’une autre
      organisation garde son compte.
    </ConfirmDialog>
  );
}
