export function validate(schema) {
  return (req, res, next) => {
    const result = schema.safeParse({ body: req.body, query: req.query, params: req.params });
    if (!result.success) return res.status(400).json({ message: 'Please check the submitted information.', issues: result.error.flatten() });
    req.validated = result.data;
    next();
  };
}
