# VENDORA
### Votre commerce. Votre univers. Votre réussite.

VENDORA est une plateforme e-commerce multi-vendeurs : boutiques indépendantes, catalogue public, espace client, espace vendeur, administration et assistant IA vendeur.

## Accès
- **Site public** : [Accueil](https://desalo.github.io/SAAS-VENDORA.GitHub.IO/)
- **Marché** : [Boutiques et commandes](https://desalo.github.io/SAAS-VENDORA.GitHub.IO/boutiques.html)
- **Espace sécurisé** : [Connexion client / vendeur / administrateur](https://desalo.github.io/SAAS-VENDORA.GitHub.IO/espace.html)
- **API** : service Node.js à déployer séparément sur Render.

## Architecture
- Frontend : HTML/CSS/JavaScript statique, compatible GitHub Pages.
- Backend : Node.js 20+, Express.
- Base de données : PostgreSQL.
- Authentification : JWT, mots de passe hachés avec bcrypt, rôles client/vendeur/admin.
- Assistant IA : API compatible OpenAI, base de connaissance boutique (produits, tailles, prix, stocks, livraison et FAQ), chat interne et validation vendeur.
- Paiements : Stripe Checkout et FedaPay Checkout (XOF, selon les moyens activés sur le compte marchand), webhooks signés.
- Déploiement : Blueprint Render dans `render.yaml`.

## Développement local
```bash
cd backend
npm install
cp .env.example .env
# Renseigner DATABASE_URL et JWT_SECRET
npm run db:migrate
npm start
```
API health check : `GET /healthz`.

## Configurer le frontend
Après déploiement de l’API, modifier `app-config.js` :
```js
window.VENDORA_API_URL = 'https://VOTRE-API.onrender.com';
```
Puis publier le commit sur GitHub Pages.

## Connexion administrateur
Ouvrir `espace.html`, choisir l'onglet **Administrateur**, puis saisir l'email et le mot de passe du compte admin. Cet onglet refuse les comptes client et vendeur. Le tableau de bord admin présente les indicateurs, les vendeurs et la gestion des comptes (suspension/réactivation).

## Créer le premier administrateur
Définir temporairement `ADMIN_EMAIL`, `ADMIN_PASSWORD` (14 caractères minimum) et `ADMIN_NAME` dans l’environnement backend, puis exécuter une seule fois :
```bash
npm run admin:create
```
Aucun mot de passe administrateur par défaut n’est créé.

## Politique commerciale et abonnements
- Aucun frais de commission n'est prélevé sur les ventes des vendeurs.
- Abonnements mensuels et annuels, en XOF : Gratuit 0 FCFA; Pro 5 000 FCFA/mois ou 50 000 FCFA/an; Business 12 000 FCFA/mois ou 120 000 FCFA/an.
- Le tarif annuel correspond à 10 mensualités (2 mois offerts).
- Le catalogue des offres est exposé par `GET /api/plans`. La facturation récurrente et l'application automatique des limites doivent encore être intégrées et testées avant encaissement.

## Assistant IA
Le vendeur configure l’activation, la langue, le ton, les instructions, la livraison et les FAQ. Le modèle reçoit uniquement les informations de la boutique authentifiée. Les brouillons restent à valider par le vendeur. L’envoi automatique est limité au chat intégré VENDORA et nécessite une activation explicite.

## Paiements
- Stripe : Checkout + webhook signé.
- FedaPay : Checkout XOF + webhook signé; le statut est relu côté serveur avant de marquer une commande payée.
- Les clés doivent être enregistrées dans Render Environment, jamais dans Git.

## Déploiement et état
Consulter [la procédure de mise en production](docs/MISE-EN-PRODUCTION.md). La création des ressources Render, la configuration des clés marchands, les tests Sandbox et l'activation de GitHub Pages restent des opérations à effectuer et à vérifier dans les comptes correspondants. Ne pas accepter de paiements réels avant validation des webhooks, des stocks, des remboursements et des tests d'intégration.
