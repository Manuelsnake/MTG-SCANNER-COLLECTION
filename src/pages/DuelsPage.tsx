import { useEffect, useState } from "react";
import { useI18n } from "../i18n";
import { collectionTools } from "../services/collectionTools";
import type { Deck } from "./deckList";
import type { DuelInvitation } from "./duels/invitation";
import { NexusExperimental } from "./duels/xmage/NexusExperimental";
import "./duels/duels.css";

export default function DuelsPage({ invite }: { invite: DuelInvitation | null; onDecks: () => void }) {
  const { language } = useI18n();
  const italian = language === "it";
  const [decks, setDecks] = useState<Deck[]>();
  const [deckError, setDeckError] = useState(false);

  useEffect(() => {
    let active = true;
    void collectionTools.listDecks().then(rows => {
      if (active) setDecks(rows.filter(deck => deck.cards.some(card => card.commander)));
    }).catch(() => {
      if (!active) return;
      setDeckError(true);
      setDecks([]);
    });
    return () => { active = false; };
  }, []);

  return <>
    {!decks && <p role="status">{italian ? "Caricamento mazzi Commander…" : "Loading Commander decks…"}</p>}
    {deckError && <p role="alert">{italian ? "Impossibile leggere i mazzi. Puoi usare il mazzo di prova." : "Decks could not be loaded. You can use the sample deck."}</p>}
    {invite && <p role="status">{italian ? "Gli inviti precedenti non sono compatibili con questa beta." : "Earlier invitations are incompatible with this beta."}</p>}
    {decks && <NexusExperimental decks={decks} italian={italian} />}
  </>;
}
