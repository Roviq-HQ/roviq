'use client';

import {
  Button,
  Can,
  Card,
  CardContent,
  Empty,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
  Skeleton,
} from '@roviq/ui';
import { testIds } from '@roviq/ui/testing/testid-registry';
import { FeatureGate } from '@web/components/features/feature-gate';
import { FeatureLocked } from '@web/components/features/feature-locked';
import { useErrorCopy } from '@web/hooks/use-error-copy';
import { Download, FileText, FileWarning } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { toast } from 'sonner';
import { downloadBase64Pdf } from '../../download-pdf';
import { ResultStatusBadge } from '../../status-badge';
import {
  type ReportCardInstance,
  useMyReportCards,
  useReportCardPdf,
} from '../../use-examinations';

const { instituteExaminations: ex } = testIds;

export default function MyReportCardsPage() {
  return (
    <FeatureGate
      feature="examination.report_cards"
      fallback={<FeatureLocked feature="examination.report_cards" />}
    >
      <MyReportCardsContent />
    </FeatureGate>
  );
}

function MyReportCardsContent() {
  const t = useTranslations('examinations');
  const errorCopy = useErrorCopy('examinations.errors');
  const [fetchPdf] = useReportCardPdf();

  const handleDownload = async (instanceId: string, studentName: string) => {
    try {
      const { data } = await fetchPdf({ variables: { instanceId } });
      if (data?.reportCardPdf)
        downloadBase64Pdf(data.reportCardPdf, `report-card-${studentName}.pdf`);
    } catch (err) {
      toast.error(errorCopy(err, t('reportCards.downloadFailed')));
    }
  };

  return (
    <Can I="read" a="ReportCard" passThrough>
      {({ isAllowed: allowed }) =>
        allowed ? (
          <div className="space-y-6" data-testid={ex.myReportCardsPage}>
            <div>
              <h1
                className="text-2xl font-semibold tracking-tight"
                data-testid={ex.myReportCardsTitle}
              >
                {t('reportCards.myTitle')}
              </h1>
              <p className="text-sm text-muted-foreground">{t('reportCards.myDescription')}</p>
            </div>

            <ReportCardsBody onDownload={handleDownload} />
          </div>
        ) : (
          <div className="flex min-h-[400px] items-center justify-center">
            <p className="text-muted-foreground">{t('accessDenied')}</p>
          </div>
        )
      }
    </Can>
  );
}

function ReportCardsBody({ onDownload }: Pick<CardGridProps, 'onDownload'>) {
  const t = useTranslations('examinations');
  const { instances, loading, error, refetch } = useMyReportCards();

  if (loading) return <CardsSkeleton />;
  if (error && instances.length === 0) {
    return (
      <Empty className="py-12" role="alert">
        <EmptyHeader>
          <EmptyMedia variant="icon">
            <FileWarning aria-hidden="true" />
          </EmptyMedia>
          <EmptyTitle data-testid={ex.myReportCardsError}>
            {t('reportCards.myLoadFailedTitle')}
          </EmptyTitle>
          <EmptyDescription>{t('reportCards.myLoadFailedDescription')}</EmptyDescription>
        </EmptyHeader>
        <Button
          variant="outline"
          size="sm"
          title={t('reportCards.retry')}
          onClick={() => void refetch()}
          data-testid={ex.myReportCardsRetryBtn}
        >
          {t('reportCards.retry')}
        </Button>
      </Empty>
    );
  }
  if (instances.length === 0) {
    return (
      <Empty className="py-12">
        <EmptyHeader>
          <EmptyMedia variant="icon">
            <FileText aria-hidden="true" />
          </EmptyMedia>
          <EmptyTitle data-testid={ex.myReportCardsEmpty}>
            {t('emptyStates.noMyReportCardsTitle')}
          </EmptyTitle>
          <EmptyDescription>{t('emptyStates.noMyReportCardsDescription')}</EmptyDescription>
        </EmptyHeader>
      </Empty>
    );
  }

  const byStudent = groupByStudent(instances);
  if (byStudent.length === 1) return <CardGrid instances={instances} onDownload={onDownload} />;
  return (
    <div className="space-y-6">
      {byStudent.map(({ studentProfileId, name, cards }) => (
        <section
          key={studentProfileId}
          className="space-y-3"
          aria-labelledby={`report-cards-of-${studentProfileId}`}
          data-testid={ex.myReportCardsChild(studentProfileId)}
        >
          <h2 id={`report-cards-of-${studentProfileId}`} className="text-lg font-semibold">
            {name}
          </h2>
          <CardGrid instances={cards} onDownload={onDownload} isUnderName />
        </section>
      ))}
    </div>
  );
}

interface CardGridProps {
  instances: ReportCardInstance[];
  onDownload: (instanceId: string, studentName: string) => void;
  /** The group heading already says whose card it is, so the term names the card. */
  isUnderName?: boolean;
}

function CardGrid({ instances, onDownload, isUnderName = false }: CardGridProps) {
  const t = useTranslations('examinations');
  return (
    <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
      {instances.map((inst) => (
        <Card key={inst.id} data-testid={ex.myReportCardRow(inst.id)}>
          <CardContent className="space-y-3 pt-6">
            <div className="flex items-start justify-between gap-2">
              <div className="space-y-0.5">
                <p className="font-medium">
                  {(isUnderName && inst.payload.termName) || inst.payload.student.name}
                </p>
                {!isUnderName && inst.payload.termName && (
                  <p className="text-xs text-muted-foreground">
                    {t('reportCards.term')}: {inst.payload.termName}
                  </p>
                )}
              </div>
              <ResultStatusBadge status={inst.resultStatus} />
            </div>
            <div className="flex items-center gap-3 text-sm text-muted-foreground">
              <span className="tabular-nums">{inst.percentage ?? '—'}%</span>
              <span>·</span>
              <span>{inst.grade ?? '—'}</span>
              {inst.rank != null && (
                <>
                  <span>·</span>
                  <span>
                    {t('results.rank')} {inst.rank}
                  </span>
                </>
              )}
            </div>
            <Button
              variant="outline"
              size="sm"
              className="gap-1.5"
              title={t('reportCards.download')}
              onClick={() => onDownload(inst.id, inst.payload.student.name)}
              data-testid={ex.myReportCardDownloadBtn(inst.id)}
            >
              <Download className="size-3.5" /> {t('reportCards.download')}
            </Button>
          </CardContent>
        </Card>
      ))}
    </div>
  );
}

/** One entry per child, by name; each child's cards keep the server's order (newest first). */
function groupByStudent(instances: ReportCardInstance[]) {
  const groups = new Map<
    string,
    { studentProfileId: string; name: string; cards: ReportCardInstance[] }
  >();
  for (const inst of instances) {
    const { studentProfileId } = inst;
    const group = groups.get(studentProfileId);
    if (group) group.cards.push(inst);
    else {
      groups.set(studentProfileId, {
        studentProfileId,
        name: inst.payload.student.name,
        cards: [inst],
      });
    }
  }
  return [...groups.values()].sort((a, b) => a.name.localeCompare(b.name));
}

function CardsSkeleton() {
  return (
    <div
      className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3"
      data-testid={ex.myReportCardsSkeleton}
    >
      {Array.from({ length: 6 }).map((_, i) => (
        // biome-ignore lint/suspicious/noArrayIndexKey: static skeleton cards
        <Skeleton key={i} className="h-36 w-full" />
      ))}
    </div>
  );
}
