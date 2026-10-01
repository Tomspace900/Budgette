# Budgette

Pilotage budgétaire personnel à trois comptes (BoursoBank, Livret A, Trade Republic).
Front React + Vite, données et authentification sur Convex, hébergement sur Vercel.

## Développement

```bash
pnpm install
pnpm exec convex dev   # pousse les fonctions sur le déploiement de dev, à laisser tourner
pnpm dev               # http://localhost:5173
pnpm test
```

Le projet utilise `pnpm` ; `npm install` ne fonctionne pas sur ce dépôt.

Pour parcourir l'interface sans se connecter, ouvrir `http://localhost:5173/?demo` : l'app
tourne alors sur des relevés fictifs gardés en mémoire, sans rien écrire sur Convex. Ce mode
n'existe que sur le serveur de développement.

## Organisation

- `src/domain` : logique pure et testée (lecture des CSV, rapprochement entre comptes, moteur
  budgétaire, règles de classement, projection). Partagée entre le navigateur et Convex.
- `src/store` : miroir en mémoire des données Convex ; `src/features/auth/ConvexSync.tsx` l'alimente.
- `convex` : schéma, fonctions, authentification (mot de passe + clés d'accès), appels Gemini.

Les fichiers CSV sont lus dans le navigateur ; seules les opérations normalisées sont envoyées.

## Données personnelles

Rien de personnel n'est versionné. Sont ignorés par git :

- `exports/` : les relevés bancaires ;
- `private/` : mes réglages (`settings.json`) et les tests qui tournent sur mes vrais relevés ;
- `.env*`, `.vercel` : adresses et jetons des déploiements.

Le code ne contient que des réglages génériques, sans montant. Les miens vivent dans Convex ;
pour les installer sur un déploiement neuf, une fois le compte créé :

```bash
pnpm seed            # déploiement de dev
pnpm seed --prod     # production ; ajouter --overwrite pour remplacer des réglages existants
```

## Mise en production

Un `git push` sur `main` suffit : Vercel lance `convex deploy --cmd 'pnpm build'`, qui pousse
d'abord les fonctions Convex en production, puis construit le front relié à ce déploiement.

Réglage unique côté Vercel, dans Settings → Environment Variables, pour l'environnement
**Production** uniquement :

| Variable | Valeur |
| --- | --- |
| `CONVEX_DEPLOY_KEY` | Clé « Production » créée dans le tableau de bord Convex (Settings → Deploy keys). |

Sans cette clé en Preview, les déploiements de prévisualisation échouent : c'est voulu, ils
ne doivent pas écrire en production. Pour vérifier une branche, `pnpm dev` puis
`http://localhost:5173/?demo`.

### Variables du déploiement Convex

À définir avec `pnpm exec convex env set NOM valeur` (ajouter `--prod` pour la production) :

| Variable | Rôle |
| --- | --- |
| `SITE_URL` | Adresse du front. Les clés d'accès et la route de l'assistante y sont liées. |
| `JWT_PRIVATE_KEY`, `JWKS` | Clés de session de Convex Auth. |
| `GEMINI_API_KEY` | Clé Google AI Studio, gardée côté serveur. |
| `GEMINI_CHAT_MODEL`, `GEMINI_CLASSIFY_MODEL` | Facultatives, pour changer de modèle. |
| `GEMINI_CHAT_THINKING` | Facultative : niveau de réflexion de l'assistante (`minimal`, `low`, `medium`, `high` par défaut). |

Changer de nom de domaine demande de mettre à jour `SITE_URL` et de recréer les clés d'accès
(connexion par mot de passe, puis Réglages → Compte).
