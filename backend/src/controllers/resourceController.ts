/**
 * 资源控制器模块
 * 处理共享资源相关的HTTP请求
 */

import { Request, Response } from 'express';
import * as resourceService from '../services/resourceService';
import { success, error, paginated, notFound, serverError } from '../utils/response';
import { isEmpty, isValidUUID } from '../utils/validator';

/**
 * 创建资源
 * POST /api/resources
 * 需要登录
 */
export const createResource = async (req: Request, res: Response): Promise<void> => {
  try {
    const userId = req.user!.userId;
    const { title, description, resource_type, file_url, file_size, tags, is_free, points_required } = req.body;
    
    // 参数验证
    if (isEmpty(title)) {
      error(res, '资源标题不能为空');
      return;
    }
    
    if (title.length > 100) {
      error(res, '资源标题不能超过100个字符');
      return;
    }
    
    // 验证资源类型
    const validTypes = ['document', 'video', 'tool', 'other'];
    if (resource_type && !validTypes.includes(resource_type)) {
      error(res, '无效的资源类型');
      return;
    }
    
    // 创建资源
    const resourceId = await resourceService.createResource(userId, {
      title,
      description,
      resource_type,
      file_url,
      file_size,
      tags,
      is_free,
      points_required,
    });
    
    success(res, { id: resourceId }, '创建成功，等待审核');
  } catch (err) {
    if (err instanceof Error) {
      error(res, err.message);
    } else {
      serverError(res);
    }
  }
};

/**
 * 获取资源详情
 * GET /api/resources/:id
 */
export const getResourceDetail = async (req: Request, res: Response): Promise<void> => {
  try {
    const { id } = req.params;
    
    if (!isValidUUID(id)) {
      error(res, '无效的资源ID');
      return;
    }
    
    const resource = await resourceService.getResourceDetail(id);
    
    success(res, resource, '获取成功');
  } catch (err) {
    if (err instanceof Error) {
      if (err.message === '资源不存在') {
        notFound(res, err.message);
      } else {
        error(res, err.message);
      }
    } else {
      serverError(res);
    }
  }
};

/**
 * 更新资源
 * PUT /api/resources/:id
 * 需要登录
 */
export const updateResource = async (req: Request, res: Response): Promise<void> => {
  try {
    const userId = req.user!.userId;
    const { id } = req.params;
    const updateParams = req.body;
    
    if (!isValidUUID(id)) {
      error(res, '无效的资源ID');
      return;
    }
    
    const updatedResource = await resourceService.updateResource(id, userId, updateParams);
    
    success(res, updatedResource, '更新成功');
  } catch (err) {
    if (err instanceof Error) {
      error(res, err.message);
    } else {
      serverError(res);
    }
  }
};

/**
 * 删除资源
 * DELETE /api/resources/:id
 * 需要登录
 */
export const deleteResource = async (req: Request, res: Response): Promise<void> => {
  try {
    const userId = req.user!.userId;
    const { id } = req.params;
    
    if (!isValidUUID(id)) {
      error(res, '无效的资源ID');
      return;
    }
    
    await resourceService.deleteResource(id, userId);
    
    success(res, null, '删除成功');
  } catch (err) {
    if (err instanceof Error) {
      error(res, err.message);
    } else {
      serverError(res);
    }
  }
};

/**
 * 搜索资源
 * GET /api/resources
 */
export const searchResources = async (req: Request, res: Response): Promise<void> => {
  try {
    const {
      keyword,
      resource_type,
      is_free,
      tags,
      sort_by,
      page = 1,
      page_size = 10,
    } = req.query;
    
    // 参数类型转换
    const searchParams = {
      keyword: keyword as string,
      resource_type: resource_type as any,
      is_free: is_free !== undefined ? is_free === 'true' : undefined,
      tags: tags ? (Array.isArray(tags) ? tags as string[] : [tags as string]) : undefined,
      sort_by: sort_by as any,
      page: Number(page),
      page_size: Math.min(Number(page_size), 50),
    };
    
    const { resources, total } = await resourceService.searchResources(searchParams);
    
    paginated(res, resources, total, searchParams.page, searchParams.page_size, '获取成功');
  } catch (err) {
    if (err instanceof Error) {
      error(res, err.message);
    } else {
      serverError(res);
    }
  }
};

/**
 * 获取我发布的资源
 * GET /api/resources/my
 * 需要登录
 */
export const getMyResources = async (req: Request, res: Response): Promise<void> => {
  try {
    const userId = req.user!.userId;
    const { page = 1, page_size = 10 } = req.query;
    
    const { resources, total } = await resourceService.getUserResources(
      userId,
      Number(page),
      Number(page_size)
    );
    
    paginated(res, resources, total, Number(page), Number(page_size), '获取成功');
  } catch (err) {
    if (err instanceof Error) {
      error(res, err.message);
    } else {
      serverError(res);
    }
  }
};

/**
 * 下载资源
 * POST /api/resources/:id/download
 * 需要登录
 */
export const downloadResource = async (req: Request, res: Response): Promise<void> => {
  try {
    const userId = req.user!.userId;
    const { id } = req.params;
    
    if (!isValidUUID(id)) {
      error(res, '无效的资源ID');
      return;
    }
    
    const fileUrl = await resourceService.downloadResource(id, userId);
    
    success(res, { file_url: fileUrl }, '获取下载链接成功');
  } catch (err) {
    if (err instanceof Error) {
      error(res, err.message);
    } else {
      serverError(res);
    }
  }
};

/**
 * 点赞资源
 * POST /api/resources/:id/like
 */
export const likeResource = async (req: Request, res: Response): Promise<void> => {
  try {
    const { id } = req.params;
    
    if (!isValidUUID(id)) {
      error(res, '无效的资源ID');
      return;
    }
    
    await resourceService.likeResource(id);
    
    success(res, null, '点赞成功');
  } catch (err) {
    if (err instanceof Error) {
      error(res, err.message);
    } else {
      serverError(res);
    }
  }
};

/**
 * 获取我的下载记录
 * GET /api/resources/downloads
 * 需要登录
 */
export const getMyDownloads = async (req: Request, res: Response): Promise<void> => {
  try {
    const userId = req.user!.userId;
    const { page = 1, page_size = 10 } = req.query;
    
    const { resources, total } = await resourceService.getUserDownloads(
      userId,
      Number(page),
      Number(page_size)
    );
    
    paginated(res, resources, total, Number(page), Number(page_size), '获取成功');
  } catch (err) {
    if (err instanceof Error) {
      error(res, err.message);
    } else {
      serverError(res);
    }
  }
};

// 导出所有控制器方法
export default {
  createResource,
  getResourceDetail,
  updateResource,
  deleteResource,
  searchResources,
  getMyResources,
  downloadResource,
  likeResource,
  getMyDownloads,
};
