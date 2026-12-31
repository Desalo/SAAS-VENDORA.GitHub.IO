# Assistant IA vendeur — spécification d'intégration

## Réglages par vendeur
Chaque boutique configure indépendamment : activation, langue, ton, horaires, délai de réponse, consignes, FAQ et réponses types.

## Connaissances autorisées
Les réponses doivent s'appuyer sur les données du vendeur connecté : catalogue, prix, variantes, stock, livraison et FAQ. Ne jamais inventer une disponibilité, un prix ou une promesse de livraison.

## Modes
- Suggestion (par défaut) : l'IA prépare une réponse, le vendeur valide et envoie.
- Automatique : possible uniquement après activation explicite, pendant les horaires configurés et sous les limites d'utilisation.

## Escalade humaine
Si la réponse est incertaine, concerne une réclamation sensible ou demande une décision commerciale, transférer la conversation au vendeur.

## Sécurité
- L'identifiant vendeur provient de la session authentifiée, jamais du corps de la requête.
- Chaque requête vérifie le propriétaire de la conversation et des données consultées.
- Les clés IA restent côté serveur dans les variables d'environnement.
- Journaliser les appels et appliquer des quotas par boutique.
- Prévoir suppression/export des données selon la politique de confidentialité.

## Statut
Ce document définit le comportement attendu. L'interface GitHub Pages publiée ici n'exécute pas elle-même un modèle IA et n'envoie pas de messages clients.
