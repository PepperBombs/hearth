/**
 * "Your data" on Me (docs/quantified.md, "Pages", decision 16, step 12):
 * where the person's numbers are kept, and who can read them there;
 * "Download my numbers", every entry of their own space as one CSV file
 * (`GET /api/me/numbers.csv`, read whole, then saved); and "Delete all my
 * numbers" (`DELETE /api/me/numbers`), whose dialog says what it does not
 * reach ("Privacy and safety") and is sent only once "I understand this
 * cannot be undone" is ticked. Once the server has deleted them, the device
 * and every page open for the person forget them
 * (`../session/numbers-deleted.ts`).
 */
import { numbersCsvName, timeZoneOf, type Space } from "@hearth/shared";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { Database, Download, Trash2 } from "lucide-react";
import { useState, type FormEvent } from "react";
import { Card, CardHeader } from "../components/card";
import type { PlainMessageKey } from "../i18n";
import { cx } from "../lib/cx";
import { saveFile } from "../lib/save-file";
import { useToday } from "../lib/use-today";
import { useDevice } from "../session/device";
import { forgetDeletedNumbers } from "../session/numbers-deleted";
import { usePreferences } from "../session/preferences";
import { useSession } from "../session/session";
import { Button, Checkbox, Dialog, DialogBody } from "../ui";
import { deleteAllMyNumbers, fetchNumbersFile } from "./api";

/**
 * What came of the last action, said in the part of the card it was taken
 * in, under its own button: the download's failure beside the download,
 * never across the line under it, where it read as the deletion's.
 */
type Said = { part: "download" | "delete"; key: PlainMessageKey; bad: boolean };

export function YourDataCard({ own }: { own: Space }) {
  const { t } = usePreferences();
  const { user } = useSession();
  const device = useDevice();
  const client = useQueryClient();
  // The file's name when the server gave none: the person's own today.
  const today = useToday(timeZoneOf(user));
  const [said, setSaid] = useState<Said | null>(null);
  const [asking, setAsking] = useState(false);

  const download = useMutation({ mutationFn: fetchNumbersFile });
  const remove = useMutation({
    mutationFn: deleteAllMyNumbers,
    // Here rather than where it is sent: the device and the pages forget the numbers also when Me was left meanwhile.
    onSuccess: () => {
      void forgetDeletedNumbers(device, client, user.id, own.id);
    },
  });

  // What the last action said goes first: a live region speaks only when its words change.
  const save = () => {
    if (download.isPending) return;
    setSaid(null);
    download.mutate(undefined, {
      onSuccess: ({ file, name }) => saveFile(file, name ?? numbersCsvName(today)),
      onError: () => setSaid({ part: "download", key: "data.downloadFailed", bad: true }),
    });
  };

  const ask = () => {
    if (remove.isPending) return;
    setSaid(null);
    remove.reset();
    setAsking(true);
  };

  const confirm = () => {
    if (remove.isPending) return;
    remove.mutate(undefined, {
      onSuccess: () => {
        setAsking(false);
        setSaid({ part: "delete", key: "data.deleted", bad: false });
      },
    });
  };

  return (
    <Card data-testid="your-data">
      <CardHeader icon={<Database size={16} aria-hidden="true" />} title={t("data.title")} />
      <div className="flex flex-col gap-4">
        <p className="text-fg-2">{t("data.kept")}</p>
        <div className="flex flex-col items-start gap-1.5">
          <Button onClick={save} aria-disabled={download.isPending || undefined}>
            <Download size={16} aria-hidden="true" />
            {download.isPending ? t("data.downloading") : t("data.download")}
          </Button>
          <span className="text-xs text-fg-3">{t("data.downloadHint")}</span>
          <SaidLine said={said} part="download" />
        </div>
        <div className="flex flex-col items-start gap-1.5 border-t border-line pt-4">
          <Button onClick={ask} aria-disabled={remove.isPending || undefined}>
            <Trash2 size={16} aria-hidden="true" />
            {t("data.delete")}
          </Button>
          <SaidLine said={said} part="delete" />
        </div>
      </div>
      <Dialog open={asking} onClose={() => setAsking(false)} label={t("data.deleteTitle")}>
        <DeleteAllForm pending={remove.isPending} failed={remove.isError} onCancel={() => setAsking(false)} onConfirm={confirm} />
      </Dialog>
    </Card>
  );
}

/**
 * A part's status line, under its button: what the last action said there,
 * or nothing. In the tree when empty, where it takes no room: a live region
 * that appears with its words is not announced.
 */
function SaidLine({ said, part }: { said: Said | null; part: Said["part"] }) {
  const { t } = usePreferences();
  const here = said?.part === part ? said : null;
  return (
    <p role="status" className={cx("text-xs empty:-mt-1.5", here?.bad ? "text-down" : "text-fg-2")}>
      {here ? t(here.key) : ""}
    </p>
  );
}

type DeleteAllFormProps = {
  pending: boolean;
  /** Whether the last try failed, which is said until the next. */
  failed: boolean;
  onCancel: () => void;
  onConfirm: () => void;
};

/** What is deleted, what is not reached, and the tick that lets it be sent. Drawn afresh, unticked, each time the dialog opens. */
function DeleteAllForm({ pending, failed, onCancel, onConfirm }: DeleteAllFormProps) {
  const { t } = usePreferences();
  const [understood, setUnderstood] = useState(false);

  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (understood) onConfirm();
  };

  return (
    <form onSubmit={submit} className="flex max-h-[calc(100dvh-34px)] flex-col">
      <DialogBody className="min-h-0 overflow-y-auto">
        <h2 className="text-md font-semibold">{t("data.deleteTitle")}</h2>
        <div className="flex flex-col gap-2 text-fg-2">
          <p>{t("data.deleteWhat")}</p>
          <p>{t("data.deleteNot")}</p>
          <ul className="list-disc pl-5" data-testid="not-reached">
            <li>{t("data.notGroups")}</li>
            <li>{t("data.notChats")}</li>
            <li>{t("data.notSeen")}</li>
            <li>{t("data.notCopies")}</li>
          </ul>
        </div>
        <Checkbox checked={understood} onChange={setUnderstood}>
          {t("data.understand")}
        </Checkbox>
        <p role="status" className="text-xs text-down empty:-mt-3.5">
          {failed ? t("data.deleteFailed") : ""}
        </p>
        <div className="flex flex-wrap justify-end gap-2">
          <Button onClick={onCancel}>{t("data.cancel")}</Button>
          <Button type="submit" variant="danger" disabled={!understood || pending}>
            {/* Both words in one cell, the one not said hidden: the button keeps the wider's width, so Cancel does not move under the finger as it is pressed. */}
            <span className="grid justify-items-center">
              <span aria-hidden={pending || undefined} className={cx("col-start-1 row-start-1", pending && "invisible")}>
                {t("data.delete")}
              </span>
              <span aria-hidden={!pending || undefined} className={cx("col-start-1 row-start-1", !pending && "invisible")}>
                {t("data.deleting")}
              </span>
            </span>
          </Button>
        </div>
      </DialogBody>
    </form>
  );
}
