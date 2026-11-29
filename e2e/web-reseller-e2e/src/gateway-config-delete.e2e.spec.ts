import { testIds } from '@roviq/ui/testing/testid-registry';
import { openGatewayPayment } from '../../shared/billing-fixture';
import { expect, test } from '../../shared/console-guardian';

const { resellerBillingGateway } = testIds;

// The first delete is refused by the server on purpose.
test.use({ failOnConsoleErrors: false });

let payment: Awaited<ReturnType<typeof openGatewayPayment>> | undefined;

test.afterEach(async () => {
  await payment?.restore();
  payment = undefined;
});

test('a gateway with an unfinished payment is kept, and can be deleted once it is paid', async ({
  page,
  request,
}) => {
  payment = await openGatewayPayment(request);
  await page.goto('/en/billing/gateway-configs');
  const card = page.getByTestId(resellerBillingGateway.card(payment.configId));

  await card.click();
  await page.getByTestId(resellerBillingGateway.deleteBtn).click();
  const dialog = page.getByRole('dialog');
  await expect(dialog.getByTestId(testIds.form.submitError)).toContainText(
    'online payments that are not completed yet',
  );
  await page.reload();
  await expect(card).toBeVisible();

  await payment.complete();
  await card.click();
  await page.getByTestId(resellerBillingGateway.deleteBtn).click();
  await expect(card).toHaveCount(0);
});
