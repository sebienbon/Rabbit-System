# Rabbit-System

Interface de réception hors ligne de Rabbit Tree. Le staff travaille dans cette interface ; le Google Sheet reste la base de référence et le staff n'y a plus accès.

- **Interface** : les fichiers à la racine (`index.html`, `js/`, …), servis par GitHub Pages. Elle garde tout dans le navigateur et envoie les opérations au Sheet en arrière-plan, même après une coupure Internet de plusieurs heures.
- **Synchro Beds24** : `dev/server/31.Beds24_sync.gs` (paiements des chambres dans les deux sens, toutes les 5 min ; mode test par défaut, voir l'en-tête du fichier).
- **Serveur** : `dev/server/30.UI_api.gs`, à coller dans le projet Apps Script lié au Sheet, publié en application web (exécuter en tant que : moi, accès : tout le monde).
- **Tests** : dans `dev/`, `npm i` puis `node --test tests/*.test.js` (serveur sur un faux Sheet), `node tests/e2e.js` (shifts), `node tests/e2e-sales.js` (ventes) `node tests/e2e-expenses.js` (dépenses) `node tests/e2e-cash.js` (caisse) `node tests/e2e-partners.js` (partenaires) , `node tests/e2e-card.js` (terminal carte), `node tests/e2e-guests.js` (New guest + Refresh) et `node tests/e2e-restart.js` (coupure + redémarrage de l'ordinateur), dans Chrome avec coupure simulée.

## Ce que fait l'interface
- Ouverture et fermeture de shift (Cashouts&Cor, ligne Cash-out dans Entries Manual).
- Vente : un ou plusieurs clients, produits de Data activities (Service, Transport, Tour), paiement ou « Unpaid ». Une ligne par produit et par client dans Entries et Entries Manual, identiques à celles des anciens dialogues.
- Factures clients : encaisser des lignes Unpaid (comme l'ancien dialogue de facturation).
- Impayé perdu (owner 07/12) : dans Guest bills, **le compte de rôle `admin` seulement** voit « Lost · the ticked lines will never be paid » : les lignes cochées passent du type de paiement Unpaid à **Lost** dans Entries et Entries Manual (même identifiant, même date, commentaire « Lost: never collected (qui, quand) »), sans argent encaissé ; « Back to unpaid » pour annuler. « Lost » n'est pas dans la liste des paiements de Data activities (jamais proposé comme moyen de payer, ni au bar). La synchro Beds24 n'envoie pas une ligne Lost comme paiement. Pour l'ouvrir aux managers : `LOST_ROLES` (30.UI_api.gs) et `canLost` (js/ledger.js). Test : `node tests/e2e-lost.js`.
- Tâches de fin de mois (owner 08/12, remplace la liste papier de l'onglet Counting) : bandeau en haut de l'app pour tous les comptes de la réception — la veille du dernier jour une ligne discrète, le **dernier jour orange** (impayés chambres + bar, contrôle Beds24 « Custom report », commissions de chacun, factures des partenaires), **le 1er orange** pour le comptage du coffre au changement de shift, **rouge** dès qu'une tâche du mois est en retard, jusqu'à ce que tout soit coché. Un clic ouvre la liste (EN / ID) ; chaque coche garde le nom, l'heure et une note (onglet `UI_MonthEnd`, jamais effacé ; « Undo » par la personne ou un manager). Le comptage du coffre se coche seul quand un comptage est terminé à partir du dernier jour. Le 2 vers 8 h, e-mail à Seb : fait / par qui / ce qui manque. Serveur : `dev/server/36.MonthEnd.gs` (à coller dans le projet Apps Script, puis lancer `ME_setup` une fois pour l'onglet et le déclencheur). Tests : `node --test tests/monthend.test.js`, `node tests/e2e-monthend.js`.
- Nouveau client hors Beds24 (repas, sunset boat…) : « + New guest » dans Guest bills, écrit dans New guest (C et F) comme l'ancien dialogue.
- Bouton Refresh en haut de chaque écran : envoie ce qui attend, lance la synchro Beds24 (si installée) puis recharge tout.
- Dépenses : les 10 boutons de l'ancien dialogue Daily Expenses, écrites comme lui (Entries, Entries Manual, « Expense… » dans New guest). « Others » est enregistré sous « other » (l'ancien dialogue les perdait).
- Caisse : phantom cash (« Cash not given » / « Cash not received », avec commentaire) et « Solved », écrits dans Cashouts&Cor comme l'ancienne fenêtre Phantom Cash ; Cash Supply (ligne Income Cash + ligne Expense Extern Cash). Le phantom cash du shift compte dans l'argent attendu à la fermeture.
- Partenaires : ventes des produits « - » de Data activities pas encore facturées, création de la facture (coût vérifié, id `B_jj/mm-hh:mm` en colonne S, PDF envoyé par email comme avant), « Paid » (ligne Payment to/From Partner, S « Settled », lignes « Paid »), suppression d'une facture non payée. Les ventes « Paid to Partner » comptent coût − prix (la commission que le partenaire nous doit).
- Terminal carte : en fin de journée, les totaux du terminal (settlement 1 et 2, cartes locales) comparés aux paiements carte enregistrés depuis le précédent settlement, moins les frais (× 0,970875 comme Card Trans.) ; une ligne dans Settlements comme l'ancien bouton ; alerte aux adresses de Protect!F si l'écart dépasse 5 000.
- Bar cash-out (TEMPORAIRE, quelques mois) : ligne « BAR Cash-out » dans Entries Manual seulement, comme avant ; ne touche pas la caisse de la réception. Code isolé : js/bar.js + bloc « BAR CASH-OUT » dans 30.UI_api.gs (voir le commentaire en tête de js/bar.js pour l'enlever).
- Ce shift : totaux par moyen de paiement, corrections et suppressions, remboursements (ligne Expense, vente marquée « Refunded »).
- Droits : le staff ne corrige que ses propres ventes de son shift ouvert ; le manager tout. Chaque opération est journalisée dans UI_Log avec les anciennes valeurs.

## Mise en place sur un Sheet
1. Dans Apps Script, lancer `UI_setup` une fois (crée UI_Users, UI_Log, UI_Shifts).
2. Dans UI_Users, une ligne par personne : identifiant, nom affiché, rôle (staff / manager / admin), adresse Gmail utilisée dans les colonnes Author, et un mot de passe dans « Set new password here » (chiffré puis effacé à la première connexion).
3. Déployer > Nouveau déploiement > Application web. Mettre l'URL `/exec` dans `js/config.js`.
4. Sur l'ordinateur de réception, se connecter une fois avec un compte manager en cochant « Make this the reception computer ».

## Publier une mise à jour
Changer `VERSION` dans `sw.js`. L'ordinateur de réception se recharge tout seul dès que personne n'est en train de saisir.

Branché sur le **vrai Sheet** « Reception - RABBIT TREE » depuis le 04/11/2026 (synchro Beds24 en mode test jusqu'à `B24_goLive`).
