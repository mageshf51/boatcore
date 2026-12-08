-- Additive update. Run as setup administrator in the existing application database.
-- Boat masters use dbo.Records and dbo.AppState, just like other editable masters.
-- Existing trips and expenses retain their dates, amounts and attachment/payment history.
CREATE OR ALTER VIEW dbo.Boats AS
SELECT Id, JSON_VALUE(Payload,'$.name') AS Name,
       CONVERT(bit,CASE WHEN JSON_VALUE(Payload,'$.active')='true' THEN 1 ELSE 0 END) AS Active,
       Payload
FROM dbo.Records WHERE Kind='boats';
GO
CREATE OR ALTER VIEW dbo.UnassignedExpenses AS
SELECT e.Id, TRY_CONVERT(uniqueidentifier,JSON_VALUE(e.Payload,'$.boatId')) AS BoatId,
       b.Name AS BoatName, TRY_CONVERT(date,JSON_VALUE(e.Payload,'$.date')) AS ExpenseDate,
       e.Amount, JSON_VALUE(e.Payload,'$.productId') AS ProductId,
       JSON_VALUE(e.Payload,'$.supplier') AS Supplier, e.Version, e.Payload
FROM dbo.Records e
LEFT JOIN dbo.Boats b ON b.Id=TRY_CONVERT(uniqueidentifier,JSON_VALUE(e.Payload,'$.boatId'))
WHERE e.Kind='expenses' AND e.TripId IS NULL;
GO
CREATE OR ALTER PROCEDURE dbo.GetUnassignedExpenses @BoatId uniqueidentifier=NULL AS
BEGIN
  SET NOCOUNT ON;
  SELECT * FROM dbo.UnassignedExpenses
  WHERE @BoatId IS NULL OR BoatId=@BoatId
  ORDER BY ExpenseDate,Id;
END;
GO
IF USER_ID('boatcore_app') IS NOT NULL
BEGIN
  GRANT SELECT ON dbo.Boats TO boatcore_app;
  GRANT SELECT ON dbo.UnassignedExpenses TO boatcore_app;
  GRANT EXECUTE ON dbo.GetUnassignedExpenses TO boatcore_app;
END;
