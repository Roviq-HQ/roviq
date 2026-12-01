import { ApolloLink } from '@apollo/client';
import { Subject } from 'rxjs';

interface SentOperation {
  name: string | undefined;
  variables: Record<string, unknown>;
  subject: Subject<ApolloLink.Result>;
}

/**
 * A link that answers nothing by itself: the test decides when each request is answered and when
 * a subscription delivers an event, so an order of arrival is stated instead of timed.
 */
export function controlledLink() {
  const sent: SentOperation[] = [];
  const link = new ApolloLink((operation) => {
    const subject = new Subject<ApolloLink.Result>();
    sent.push({ name: operation.operationName, variables: operation.variables, subject });
    return subject;
  });
  const operations = (name: string) => sent.filter((operation) => operation.name === name);

  return {
    link,
    /** How many times the operation was sent. */
    count: (name: string) => operations(name).length,
    /** The variables of each time the operation was sent. */
    variables: (name: string) => operations(name).map((operation) => operation.variables),
    /** Answers the nth request of the operation (0 is the first). */
    answer: (name: string, nth: number, data: Record<string, unknown>) => {
      const { subject } = operations(name)[nth];
      subject.next({ data });
      subject.complete();
    },
    /** Delivers an event of a subscription. */
    deliver: (name: string, data: Record<string, unknown>) => {
      for (const { subject } of operations(name)) subject.next({ data });
    },
  };
}
