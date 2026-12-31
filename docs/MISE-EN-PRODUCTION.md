# VENDORA — mise en production

## Politique commerciale
- Aucun forfait gratuit permanent. Un seul essai vendeur de 15 jours commence à la création du compte vendeur et de sa boutique.
- Après 15 jours, les routes API vendeur répondent automatiquement HTTP 402 si aucun abonnement payant actif n'est enregistré. La boutique et ses produits sont masqués du catalogue public.
- Acheteurs : compte gratuit. Vendeurs : abonnements Pro et Business uniquement, mensuels ou annuels en XOF.
- Pro : 5 000 FCFA/mois ou 50 000 FCFA/an. Business : 12 000 FCFA/mois ou 120 000 FCFA/an (2 mois offerts).
- Commission sur les ventes : 0 %.
- `GET /api/plans` expose `freePlan:false`, `trialDays:15` et les deux offres payantes.
- La facturation récurrente, les webhooks d'abonnement et l'activation/renouvellement automatiques après paiement doivent être intégrés et testés avant commercialisation.

## Ce qui est ajouté
- API Node.js / Express sous `backend/`.
- PostgreSQL et schéma SQL.
- Inscription / connexion JWT et rôles client, vendeur, administrateur.
- Catalogue public, gestion vendeur des produits et commandes.
- Création de commande avec revalidation du prix et réservation transactionnelle du stock.
- Assistant IA vendeur relié à une API compatible OpenAI; brouillon par défaut, validation humaine.
- Paiement Stripe Checkout et confirmation exclusivement par webhook signé.
- Contrôles de base, limitation de débit, Helmet, tests de contrat.
- Blueprint Render dans `render.yaml`.

## Déploiement Render
1. Dans Render, créer un Blueprint depuis ce dépôt et sélectionner `render.yaml`.
2. Examiner les ressources proposées avant de les appliquer. Le Blueprint ajoute une base PostgreSQL et un service Web distincts; il ne remplace pas un service existant.
3. Ajouter les secrets dans l'onglet Environment du service : `OPENAI_API_KEY`, `STRIPE_SECRET_KEY`, `STRIPE_WEBHOOK_SECRET`.
4. Configurer l'URL de webhook Stripe vers `https://VOTRE-API/api/payments/stripe/webhook`.
5. Dans FedaPay, configurer les clés Sandbox puis le secret webhook. URL webhook : `https://VOTRE-API/api/payments/fedapay/webhook`. Le serveur vérifie la signature `X-FEDAPAY-SIGNATURE` avec le SDK officiel, puis relit la transaction via l'API FedaPay avant de confirmer le paiement. Utiliser `FEDAPAY_ENV=sandbox` jusqu'à la validation complète.
6. Remplacer `CORS_ORIGINS` par les domaines réels du frontend et ajouter le domaine personnalisé s'il existe.
7. Définir `APP_PUBLIC_URL`, `FEDAPAY_SECRET_KEY`, `FEDAPAY_WEBHOOK_SECRET`, `FEDAPAY_ENV`, `OPENAI_API_KEY`, `STRIPE_SECRET_KEY` et `STRIPE_WEBHOOK_SECRET` dans les variables Render. Les clés secrètes ne doivent jamais être commitées.

## Initialiser un administrateur
Aucun compte administrateur avec mot de passe par défaut n'est créé. Après le premier déploiement, créer un utilisateur initial en base via une procédure sécurisée d'administration, puis lui attribuer le rôle `admin`. Ne jamais exposer une route publique de promotion de rôle.

## Limites avant une ouverture commerciale
- Les tests actuels sont des tests de contrat statiques; compléter avec tests d'intégration PostgreSQL, tests de bout en bout et audit indépendant.
- Stripe exige un compte marchand éligible, des clés actives et un webhook signé.
- FedaPay Checkout est codé, mais doit être validé en Sandbox avec le compte marchand et les opérateurs réellement activés.
- Le frontend publié précédemment est une vitrine statique; ses formulaires et espaces ne sont pas encore reliés à ces endpoints.
- La génération IA nécessite une clé fournisseur valide et une politique de confidentialité/limitation de coûts.
- Ajouter emails transactionnels, journal d'audit, sauvegardes, supervision et politique de remboursement avant production.
