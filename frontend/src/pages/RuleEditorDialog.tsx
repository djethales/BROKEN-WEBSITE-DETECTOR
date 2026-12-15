import { useState, type FormEvent } from 'react';
import {
  Alert,
  Box,
  Button,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  FormControlLabel,
  MenuItem,
  Switch,
  TextField,
} from '@mui/material';
import {
  rulesApi,
  type DefaultRule,
  type DomCheck,
  type IncidentType,
  type Rule,
  type RuleConditions,
  type RuleSource,
  type RuleVerdict,
} from '../api';
import {
  domCheckLabels,
  incidentTypes,
  ruleSourceLabels,
  ruleVerdictLabels,
  statusLabel,
} from '../presentation';
import { errorMessage } from '../ui';

/** L'API attend l'absence du champ à la création, et `null` pour l'effacer ensuite. */
export function withoutEmpty(conditions: RuleConditions): RuleConditions {
  return Object.fromEntries(
    Object.entries(conditions).filter(([, value]) => value !== null && value !== undefined),
  ) as unknown as RuleConditions;
}

/** `rule` : modification ; `template` : copie d'une règle par défaut ; sinon, nouvelle règle. */
export interface EditorTarget {
  rule?: Rule;
  template?: DefaultRule;
}

export function RuleEditorDialog({
  target,
  onSaved,
  onClose,
}: {
  target: EditorTarget;
  onSaved: () => void;
  onClose: () => void;
}) {
  const initial = target.rule ?? target.template;
  const [ruleId, setRuleId] = useState(target.rule?.ruleId ?? target.template?.id ?? '');
  const [form, setForm] = useState({
    description: initial?.description ?? '',
    source: initial?.source ?? ('console' as RuleSource),
    resourceType: initial?.resourceType ?? '',
    urlMatch: initial?.urlMatch ?? '',
    textMatch: initial?.textMatch ?? '',
    statusMatch: initial?.statusMatch ?? '',
    firstPartyOnly: initial?.firstPartyOnly ?? false,
    minCount: initial?.minCount ? String(initial.minCount) : '',
    domCheck: initial?.domCheck ?? ('visibleTextTooShort' as DomCheck),
    verdict: initial?.verdict ?? ('IGNORE' as RuleVerdict),
    incidentType: initial?.incidentType ?? ('OTHER' as IncidentType),
  });
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const onDom = form.source === 'dom';
  const set = (change: Partial<typeof form>) => setForm((current) => ({ ...current, ...change }));

  async function submit(event: FormEvent) {
    event.preventDefault();
    const conditions: RuleConditions = {
      description: form.description.trim(),
      source: form.source,
      resourceType: (!onDom && form.resourceType.trim()) || null,
      urlMatch: (!onDom && form.urlMatch) || null,
      textMatch: (!onDom && form.textMatch) || null,
      statusMatch: (!onDom && form.statusMatch) || null,
      firstPartyOnly: (!onDom && form.firstPartyOnly) || null,
      minCount: !onDom && form.minCount ? Number(form.minCount) : null,
      domCheck: onDom ? form.domCheck : null,
      verdict: form.verdict,
      incidentType: form.verdict === 'BROKEN' ? form.incidentType : null,
    };
    setSaving(true);
    setError('');
    try {
      if (target.rule) {
        await rulesApi.update(target.rule.id, conditions);
      } else {
        await rulesApi.create({ ...withoutEmpty(conditions), ruleId: ruleId.trim(), isActive: true });
      }
      onSaved();
      onClose();
    } catch (saveError: unknown) {
      setError(errorMessage(saveError));
      setSaving(false);
    }
  }

  const text = (
    key: 'resourceType' | 'urlMatch' | 'textMatch' | 'statusMatch',
    label: string,
    helperText: string,
    maxLength = 256,
  ) => (
    <TextField
      label={label}
      helperText={helperText}
      value={form[key]}
      onChange={(event) => set({ [key]: event.target.value })}
      slotProps={{ htmlInput: { maxLength } }}
    />
  );

  const choice = <T extends string>(
    label: string,
    value: T,
    labels: Array<[T, string]>,
    onChange: (value: T) => void,
  ) => (
    <TextField
      select
      label={label}
      value={value}
      onChange={(event) => onChange(event.target.value as T)}
    >
      {labels.map(([option, optionLabel]) => (
        <MenuItem key={option} value={option}>
          {optionLabel}
        </MenuItem>
      ))}
    </TextField>
  );

  return (
    <Dialog open onClose={saving ? undefined : onClose} fullWidth maxWidth="md">
      <Box component="form" onSubmit={(event: FormEvent) => void submit(event)}>
        <DialogTitle>
          {target.rule
            ? 'Modifier la règle'
            : target.template
              ? 'Personnaliser la règle par défaut'
              : 'Nouvelle règle'}
        </DialogTitle>
        <DialogContent>
          {error && <Alert severity="error">{error}</Alert>}
          <Box className="form-grid">
            <TextField
              required
              label="Identifiant"
              value={ruleId}
              disabled={Boolean(initial)}
              onChange={(event) => setRuleId(event.target.value)}
              helperText={initial ? 'Non modifiable.' : 'Exemple : IGNORE_CHAT'}
              slotProps={{ htmlInput: { maxLength: 80 } }}
            />
            <TextField
              required
              label="Description"
              value={form.description}
              onChange={(event) => set({ description: event.target.value })}
              slotProps={{ htmlInput: { maxLength: 300 } }}
            />
            {choice(
              'Erreurs concernées',
              form.source,
              Object.entries(ruleSourceLabels) as Array<[RuleSource, string]>,
              (source) => set({ source }),
            )}
            {choice(
              'Résultat',
              form.verdict,
              Object.entries(ruleVerdictLabels) as Array<[RuleVerdict, string]>,
              (verdict) => set({ verdict }),
            )}
            {form.verdict === 'BROKEN' &&
              choice(
                'Type d’incident',
                form.incidentType,
                incidentTypes.map((type): [IncidentType, string] => [type, statusLabel(type)]),
                (incidentType) => set({ incidentType }),
              )}
            {onDom ? (
              choice(
                'Vérification',
                form.domCheck,
                Object.entries(domCheckLabels) as Array<[DomCheck, string]>,
                (domCheck) => set({ domCheck }),
              )
            ) : (
              <>
                {text('textMatch', 'Texte de l’erreur', 'Expression régulière. Vide : tous les textes.')}
                {text('urlMatch', 'Adresse du fichier', 'Expression régulière. Vide : toutes les adresses.')}
                {text('statusMatch', 'Statut de la requête', 'Expression régulière. Exemple : ^5')}
                {text('resourceType', 'Type de ressource', 'Exemple : script, stylesheet, image', 120)}
                <TextField
                  type="number"
                  label="Nombre minimal d’erreurs"
                  value={form.minCount}
                  onChange={(event) => set({ minCount: event.target.value })}
                  helperText="Vide : dès la première."
                  slotProps={{ htmlInput: { min: 1, max: 10000, step: 1 } }}
                />
                <FormControlLabel
                  control={
                    <Switch
                      checked={form.firstPartyOnly}
                      onChange={(event) => set({ firstPartyOnly: event.target.checked })}
                    />
                  }
                  label="Seulement les fichiers du site"
                />
              </>
            )}
          </Box>
        </DialogContent>
        <DialogActions className="dialog-actions">
          <Button className="cancel-action" disabled={saving} onClick={onClose}>
            Annuler
          </Button>
          <Button
            type="submit"
            className="primary-action"
            disabled={saving || !ruleId.trim() || !form.description.trim()}
          >
            {saving ? 'Enregistrement…' : 'Enregistrer'}
          </Button>
        </DialogActions>
      </Box>
    </Dialog>
  );
}
