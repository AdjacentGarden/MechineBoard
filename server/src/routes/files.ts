import { Router } from 'express';
import { SftpService } from '../files/sftpService.js';

export function createFilesRouter(sftpService: SftpService): Router {
  const router = Router();

  router.get('/:id/list', async (req, res, next) => {
    try {
      const dirPath = typeof req.query.path === 'string' ? req.query.path : undefined;
      const listing = await sftpService.listDir(req.params.id, dirPath);
      res.json(listing);
    } catch (err) {
      next(err);
    }
  });

  router.get('/:id/read', async (req, res, next) => {
    try {
      const filePath = typeof req.query.path === 'string' ? req.query.path : '';
      if (!filePath) {
        res.status(400).json({ error: 'Query parameter "path" is required' });
        return;
      }
      const data = await sftpService.readFile(req.params.id, filePath);
      res.json(data);
    } catch (err) {
      next(err);
    }
  });

  router.put('/:id/write', async (req, res, next) => {
    try {
      const filePath = typeof req.body?.path === 'string' ? req.body.path : '';
      const content = typeof req.body?.content === 'string' ? req.body.content : undefined;
      if (!filePath || content === undefined) {
        res.status(400).json({ error: 'Body fields "path" and "content" are required' });
        return;
      }
      const result = await sftpService.writeFile(req.params.id, filePath, content);
      res.json(result);
    } catch (err) {
      next(err);
    }
  });

  router.get('/:id/download', async (req, res, next) => {
    try {
      const filePath = typeof req.query.path === 'string' ? req.query.path : '';
      const inline = req.query.inline === '1' || req.query.inline === 'true';
      if (!filePath) {
        res.status(400).json({ error: 'Query parameter "path" is required' });
        return;
      }
      await sftpService.streamDownload(req.params.id, filePath, res, inline);
    } catch (err) {
      next(err);
    }
  });

  router.post('/:id/upload', async (req, res, next) => {
    try {
      const dirPath = typeof req.query.path === 'string' ? req.query.path : '';
      if (!dirPath) {
        res.status(400).json({ error: 'Query parameter "path" is required' });
        return;
      }
      const result = await sftpService.streamUpload(req.params.id, dirPath, req);
      res.json(result);
    } catch (err) {
      next(err);
    }
  });

  router.post('/:id/mkdir', async (req, res, next) => {
    try {
      const dirPath = typeof req.body?.path === 'string' ? req.body.path : '';
      if (!dirPath) {
        res.status(400).json({ error: 'Body field "path" is required' });
        return;
      }
      const result = await sftpService.mkdir(req.params.id, dirPath);
      res.status(201).json(result);
    } catch (err) {
      next(err);
    }
  });

  router.post('/:id/rename', async (req, res, next) => {
    try {
      const oldPath = typeof req.body?.oldPath === 'string' ? req.body.oldPath : '';
      const newPath = typeof req.body?.newPath === 'string' ? req.body.newPath : '';
      if (!oldPath || !newPath) {
        res.status(400).json({ error: 'Body fields "oldPath" and "newPath" are required' });
        return;
      }
      const result = await sftpService.rename(req.params.id, oldPath, newPath);
      res.json(result);
    } catch (err) {
      next(err);
    }
  });

  router.delete('/:id/delete', async (req, res, next) => {
    try {
      const targetPath = typeof req.query.path === 'string' ? req.query.path : '';
      const recursive = req.query.recursive === '1' || req.query.recursive === 'true';
      if (!targetPath) {
        res.status(400).json({ error: 'Query parameter "path" is required' });
        return;
      }
      const result = await sftpService.remove(req.params.id, targetPath, recursive);
      res.json(result);
    } catch (err) {
      next(err);
    }
  });

  return router;
}
