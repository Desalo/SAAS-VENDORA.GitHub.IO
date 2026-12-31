# VENDORA — mise en production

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
5. Pour les paiements Mobile Money, configurer et tester un compte marchand FedaPay. Le connecteur FedaPay n'est pas encore activé dans cette version : ne pas présenter le paiement Mobile Money comme disponible avant son intégration et ses tests de webhook.
6. Remplacer `CORS_ORIGINS` par les domaines réels du frontend et ajouter le domaine personnalisé s'il existe.

## Initialiser un administrateur
Aucun compte administrateur avec mot de passe par défaut n'est créé. Après le premier déploiement, créer un utilisateur initial en base via une procédure sécurisée d'administration, puis lui attribuer le rôle `admin`. Ne jamais exposer une route publique de promotion de rôle.

## Limites avant une ouverture commerciale
- Les tests actuels sont des tests de contrat statiques; compléter avec tests d'intégration PostgreSQL, tests de bout en bout et audit indépendant.
- Stripe exige un compte marchand éligible, des clés actives et un webhook signé.
- FedaPay / Mobile Money doit être implémenté et validé séparément.
- Le frontend publié précédemment est une vitrine statique; ses formulaires et espaces ne sont pas encore reliés à ces endpoints.
- La génération IA nécessite une clé fournisseur valide et une politique de confidentialité/limitation de coûts.
- Ajouter emails transactionnels, journal d'audit, sauvegardes, supervision et politique de remboursement avant production.
