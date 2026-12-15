import { useState } from 'react';
import { Alert, Box, Button, Snackbar, Stack } from '@mui/material';
import AddRoundedIcon from '@mui/icons-material/AddRounded';
import UploadFileRoundedIcon from '@mui/icons-material/UploadFileRounded';
import { useOutletContext } from 'react-router-dom';
import { rulesApi, type DefaultRule, type RuleConditions, type SessionUser } from '../api';
import {
  canAdminister,
  domCheckLabels,
  ruleSourceLabels,
  ruleVerdictLabels,
  statusLabel,
} from '../presentation';
import { ConfirmDialog, EmptyState, LoadState, PageHeading, Panel, plural, useLoad } from '../ui';
import { ImportRulesDialog } from './ImportRulesDialog';
import { RuleEditorDialog, withoutEmpty, type EditorTarget } from './RuleEditorDialog';

function describe(rule: RuleConditions): string {
  const result = ruleVerdictLabels[rule.verdict];
  return [
    rule.verdict === 'BROKEN' && rule.incidentType
      ? `${result} (${statusLabel(rule.incidentType)})`
      : result,
    ruleSourceLabels[rule.source],
    rule.domCheck && domCheckLabels[rule.domCheck],
    rule.resourceType && `ressource : ${rule.resourceType}`,
    rule.urlMatch && `adresse : ${rule.urlMatch}`,
    rule.textMatch && `texte : ${rule.textMatch}`,
    rule.statusMatch && `statut : ${rule.statusMatch}`,
    rule.firstPartyOnly && 'fichiers du site uniquement',
    rule.minCount && rule.minCount > 1 && `au moins ${rule.minCount} fois`,
  ]
    .filter(Boolean)
    .join(' · ');
}

/** Copie inactive d'une règle par défaut : c'est ce qui la désactive pour l'organisation. */
function disableDefault({ id, ...conditions }: DefaultRule) {
  return rulesApi.create({ ...withoutEmpty(conditions), ruleId: id, isActive: false });
}

interface Confirmation {
  title: string;
  text: string;
  label: string;
  danger?: boolean;
  notice: string;
  action: () => Promise<unknown>;
}

export function RulesPage() {
  const user = useOutletContext<SessionUser>();
  const editable = canAdminister(user.role);
  const rules = useLoad('rules', async () => {
    const [own, defaults] = await Promise.all([rulesApi.listAll(), rulesApi.defaults()]);
    return { own, defaults: defaults.data };
  });
  const [editor, setEditor] = useState<EditorTarget | null>(null);
  const [confirmation, setConfirmation] = useState<Confirmation | null>(null);
  const [importing, setImporting] = useState(false);
  const [notice, setNotice] = useState('');

  return (
    <Stack className="sites-page" spacing={2.25}>
      <PageHeading
        kicker="DÉTECTION"
        title="Règles"
        subtitle="Elles décident si une erreur relevée sur un site est ignorée, à surveiller ou une panne."
      >
        {editable && (
          <>
            <Button
              className="filter-submit import-action"
              startIcon={<UploadFileRoundedIcon />}
              onClick={() => setImporting(true)}
            >
              Importer des règles
            </Button>
            <Button
              className="primary-action"
              startIcon={<AddRoundedIcon />}
              disabled={!rules.data}
              onClick={() => setEditor({})}
            >
              Nouvelle règle
            </Button>
          </>
        )}
      </PageHeading>
      {!editable && (
        <Alert severity="info">
          Seuls les propriétaires et les administrateurs peuvent modifier les règles.
        </Alert>
      )}
      <LoadState state={rules} label="Chargement des règles">
        {({ own, defaults }) => {
          const defaultIds = new Set(defaults.map((rule) => rule.id));
          const ownByRuleId = new Map(own.map((rule) => [rule.ruleId, rule]));
          return (
            <>
              <Panel
                title="Règles de votre organisation"
                subtitle={`${plural(own.length, 'règle')} · prises en compte dès le prochain contrôle, avant les règles par défaut`}
              >
                {own.length === 0 ? (
                  <EmptyState title="Aucune règle propre à votre organisation">
                    Les règles par défaut ci-dessous s’appliquent.
                  </EmptyState>
                ) : (
                  own.map((rule) => {
                    const replaces = defaultIds.has(rule.ruleId);
                    return (
                      <Box className="data-row" key={rule.id}>
                        <Box className="row-copy">
                          <strong>{rule.description}</strong>
                          <small>
                            {rule.ruleId} · {describe(rule)}
                          </small>
                          {replaces && (
                            <small>
                              {rule.isActive
                                ? 'Remplace la règle par défaut du même nom.'
                                : 'La règle par défaut du même nom est désactivée.'}
                            </small>
                          )}
                        </Box>
                        <Box className="row-actions">
                          <small>{rule.isActive ? 'Active' : 'Inactive'}</small>
                          {editable && (
                            <>
                              <Button className="filter-submit" onClick={() => setEditor({ rule })}>
                                Modifier
                              </Button>
                              <Button
                                className="filter-submit"
                                onClick={() =>
                                  setConfirmation({
                                    title: rule.isActive ? 'Désactiver la règle ?' : 'Activer la règle ?',
                                    text: `« ${rule.description} » ${rule.isActive ? 'ne sera plus appliquée' : 'sera appliquée'} aux prochains contrôles.`,
                                    label: rule.isActive ? 'Désactiver' : 'Activer',
                                    notice: rule.isActive ? 'Règle désactivée.' : 'Règle activée.',
                                    action: () =>
                                      rulesApi.update(rule.id, { isActive: !rule.isActive }),
                                  })
                                }
                              >
                                {rule.isActive ? 'Désactiver' : 'Activer'}
                              </Button>
                              <Button
                                className="filter-submit"
                                onClick={() =>
                                  setConfirmation({
                                    title: 'Supprimer la règle ?',
                                    text: `« ${rule.description} » sera supprimée définitivement.${
                                      replaces ? ' La règle par défaut s’appliquera de nouveau.' : ''
                                    }`,
                                    label: 'Supprimer',
                                    danger: true,
                                    notice: 'Règle supprimée.',
                                    action: () => rulesApi.remove(rule.id),
                                  })
                                }
                              >
                                Supprimer
                              </Button>
                            </>
                          )}
                        </Box>
                      </Box>
                    );
                  })
                )}
              </Panel>

              <Panel
                title="Règles par défaut"
                subtitle="Fournies avec l’application. Vos changements ne concernent que votre organisation."
              >
                {defaults.map((rule) => {
                  const override = ownByRuleId.get(rule.id);
                  return (
                    <Box className="data-row" key={rule.id}>
                      <Box className="row-copy">
                        <strong>{rule.description}</strong>
                        <small>
                          {rule.id} · {describe(rule)}
                        </small>
                      </Box>
                      <Box className="row-actions">
                        {override && (
                          <small>{override.isActive ? 'Personnalisée' : 'Désactivée'}</small>
                        )}
                        {!override && editable && (
                          <>
                            <Button
                              className="filter-submit"
                              onClick={() => setEditor({ template: rule })}
                            >
                              Personnaliser
                            </Button>
                            <Button
                              className="filter-submit"
                              onClick={() =>
                                setConfirmation({
                                  title: 'Désactiver la règle par défaut ?',
                                  text: `« ${rule.description} » ne sera plus appliquée à votre organisation. Pour la rétablir, supprimez la règle inactive qui sera ajoutée à votre liste.`,
                                  label: 'Désactiver',
                                  notice: 'Règle par défaut désactivée.',
                                  action: () => disableDefault(rule),
                                })
                              }
                            >
                              Désactiver
                            </Button>
                          </>
                        )}
                      </Box>
                    </Box>
                  );
                })}
              </Panel>
            </>
          );
        }}
      </LoadState>
      {editor && (
        <RuleEditorDialog
          target={editor}
          onSaved={() => {
            setNotice('Règle enregistrée.');
            rules.reload();
          }}
          onClose={() => setEditor(null)}
        />
      )}
      {importing && (
        <ImportRulesDialog onImported={rules.reload} onClose={() => setImporting(false)} />
      )}
      {confirmation && (
        <ConfirmDialog
          title={confirmation.title}
          confirmLabel={confirmation.label}
          danger={confirmation.danger}
          onConfirm={async () => {
            await confirmation.action();
            setNotice(confirmation.notice);
            rules.reload();
          }}
          onClose={() => setConfirmation(null)}
        >
          {confirmation.text}
        </ConfirmDialog>
      )}
      <Snackbar
        open={Boolean(notice)}
        autoHideDuration={4500}
        onClose={() => setNotice('')}
        message={notice}
      />
    </Stack>
  );
}
