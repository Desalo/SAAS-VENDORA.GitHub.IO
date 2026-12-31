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
- Aucun forfait gratuit permanent. Chaque nouveau vendeur reçoit un essai gratuit unique de 15 jours, démarrant lors de la création de sa boutique.
- À la fin du 15e jour, les accès API vendeur sont automatiquement suspendus sans abonnement payant actif. La boutique et ses produits sont masqués du catalogue public.
- Abonnements payants mensuels et annuels en XOF : Pro 5 000 FCFA/mois ou 50 000 FCFA/an; Business 12 000 FCFA/mois ou 120 000 FCFA/an. Le tarif annuel correspond à 10 mensualités (2 mois offerts).
- Les acheteurs conservent un compte gratuit. VENDORA prélève 0 % de commission sur les ventes.
- `GET /api/plans` expose uniquement Pro et Business, avec `freePlan:false` et `trialDays:15`.
- Le contrôle d'accès à l'expiration est appliqué côté API. L'activation automatique après paiement récurrent, les webhooks d'abonnement et le portail de facturation restent à intégrer et tester avant commercialisation.

## Assistant IA
Le vendeur configure l’activation, la langue, le ton, les instructions, la livraison et les FAQ. Le modèle reçoit uniquement les informations de la boutique authentifiée. Les brouillons restent à valider par le vendeur. L’envoi automatique est limité au chat intégré VENDORA et nécessite une activation explicite.

## Paiements
- Stripe : Checkout + webhook signé.
- FedaPay : Checkout XOF + webhook signé; le statut est relu côté serveur avant de marquer une commande payée.
- Les clés doivent être enregistrées dans Render Environment, jamais dans Git.

## Déploiement et état
Consulter [la procédure de mise en production](docs/MISE-EN-PRODUCTION.md). La création des ressources Render, la configuration des clés marchands, les tests Sandbox et l'activation de GitHub Pages restent des opérations à effectuer et à vérifier dans les comptes correspondants. Ne pas accepter de paiements réels avant validation des webhooks, des stocks, des remboursements et des tests d'intégration.
