/**
 * 订单服务模块
 * 处理交易订单相关的业务逻辑，包括创建订单、支付、发货、确认收货等
 */

import { v4 as uuidv4 } from 'uuid';
import { query, execute, getConnection } from '../utils/database';
import { Order, CreateOrderParams, UpdateOrderParams, Review, CreateReviewParams } from '../types';
import { RowDataPacket } from 'mysql2';
import * as itemService from './itemService';
import * as userService from './userService';

/**
 * 生成订单编号
 * 格式：年月日时分秒 + 6位随机数
 * 例如：20231225143052123456
 * 
 * @returns 返回订单编号
 */
const generateOrderNo = (): string => {
  const now = new Date();
  const year = now.getFullYear();
  const month = String(now.getMonth() + 1).padStart(2, '0');
  const day = String(now.getDate()).padStart(2, '0');
  const hour = String(now.getHours()).padStart(2, '0');
  const minute = String(now.getMinutes()).padStart(2, '0');
  const second = String(now.getSeconds()).padStart(2, '0');
  const random = String(Math.floor(Math.random() * 1000000)).padStart(6, '0');
  
  return `${year}${month}${day}${hour}${minute}${second}${random}`;
};

/**
 * 创建订单
 * 买家下单购买物品
 * 
 * @param buyerId - 买家用户ID
 * @param params - 创建订单参数
 * @returns 返回新订单的ID和订单编号
 */
export const createOrder = async (
  buyerId: string,
  params: CreateOrderParams
): Promise<{ orderId: string; orderNo: string }> => {
  const { item_id, delivery_method = 'face_to_face', delivery_address, remark } = params;
  
  // 获取物品信息
  const item = await itemService.getItemById(item_id);
  
  // 检查物品状态是否可购买
  if (item.status !== 'published') {
    if (item.status === 'draft') {
      throw new Error('该物品尚未发布，无法购买');
    } else if (item.status === 'sold') {
      throw new Error('该物品已售出');
    } else if (item.status === 'removed') {
      throw new Error('该物品已下架');
    } else if (item.status === 'reserved') {
      throw new Error('该物品已被预订');
    } else {
      throw new Error('该物品当前状态不可购买');
    }
  }
  
  // 检查是否是自己的物品
  if (item.seller_id === buyerId) {
    throw new Error('不能购买自己的物品');
  }
  
  const connection = await getConnection();
  
  try {
    await connection.beginTransaction();
    
    // 生成订单ID和订单编号
    const orderId = uuidv4();
    const orderNo = generateOrderNo();
    
    // 创建订单
    await connection.execute(
      `INSERT INTO orders 
       (id, order_no, item_id, seller_id, buyer_id, price, delivery_method, delivery_address, remark)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        orderId,
        orderNo,
        item_id,
        item.seller_id,
        buyerId,
        item.price,
        delivery_method,
        delivery_address || null,
        remark || null,
      ]
    );
    
    // 将物品状态改为已预订
    await connection.execute(
      'UPDATE items SET status = "reserved" WHERE id = ?',
      [item_id]
    );
    
    await connection.commit();
    
    return { orderId, orderNo };
  } catch (error) {
    await connection.rollback();
    throw error;
  } finally {
    connection.release();
  }
};

/**
 * 根据ID或订单号获取订单详情
 * 支持UUID格式的订单ID或数字格式的订单号
 * 
 * @param orderIdOrNo - 订单ID或订单号
 * @returns 返回订单详情
 */
export const getOrderById = async (orderIdOrNo: string): Promise<Order> => {
  // 判断是UUID格式还是订单号格式
  const isUUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(orderIdOrNo);
  
  const orders = await query<Order>(
    isUUID ? 'SELECT * FROM orders WHERE id = ?' : 'SELECT * FROM orders WHERE order_no = ?',
    [orderIdOrNo]
  );
  
  if (orders.length === 0) {
    throw new Error('订单不存在');
  }
  
  return orders[0];
};

/**
 * 获取订单详情（包含物品和用户信息）
 * 
 * @param orderId - 订单ID
 * @param userId - 当前用户ID（用于权限检查）
 */
export const getOrderDetail = async (
  orderId: string,
  userId: string
): Promise<any> => {
  const order = await getOrderById(orderId);
  
  // 检查权限：只有买家或卖家可以查看
  if (order.buyer_id !== userId && order.seller_id !== userId) {
    throw new Error('无权查看此订单');
  }
  
  // 获取物品信息
  const item = await itemService.getItemById(order.item_id);
  
  // 获取买家和卖家信息
  const buyer = await userService.getUserPublicInfo(order.buyer_id);
  const seller = await userService.getUserPublicInfo(order.seller_id);
  
  return {
    ...order,
    item,
    buyer,
    seller,
  };
};

/**
 * 支付订单
 * 
 * @param orderId - 订单ID
 * @param buyerId - 买家ID
 * @param paymentMethod - 支付方式
 */
export const payOrder = async (
  orderIdOrNo: string,
  buyerId: string,
  paymentMethod: string
): Promise<void> => {
  const order = await getOrderById(orderIdOrNo);
  
  // 检查权限
  if (order.buyer_id !== buyerId) {
    throw new Error('无权操作此订单');
  }
  
  // 检查订单状态
  if (order.status !== 'pending') {
    throw new Error('订单状态不正确');
  }
  
  // 更新订单状态为已支付（使用真正的订单ID）
  await execute(
    'UPDATE orders SET status = "paid", payment_method = ?, payment_time = NOW() WHERE id = ?',
    [paymentMethod, order.id]
  );
};

/**
 * 发货/确认交易
 * 卖家确认已交付物品
 * 
 * @param orderId - 订单ID
 * @param sellerId - 卖家ID
 */
export const shipOrder = async (
  orderIdOrNo: string,
  sellerId: string
): Promise<void> => {
  const order = await getOrderById(orderIdOrNo);
  
  // 检查权限
  if (order.seller_id !== sellerId) {
    throw new Error('无权操作此订单');
  }
  
  // 检查订单状态
  if (order.status !== 'paid') {
    throw new Error('订单状态不正确，需要先支付');
  }
  
  // 更新订单状态（使用真正的订单ID）
  await execute(
    'UPDATE orders SET status = "shipping", delivery_time = NOW() WHERE id = ?',
    [order.id]
  );
};

/**
 * 确认收货
 * 买家确认收到物品，交易完成
 * 
 * @param orderIdOrNo - 订单ID或订单号
 * @param buyerId - 买家ID
 */
export const completeOrder = async (
  orderIdOrNo: string,
  buyerId: string
): Promise<void> => {
  const order = await getOrderById(orderIdOrNo);
  
  // 检查权限
  if (order.buyer_id !== buyerId) {
    throw new Error('无权操作此订单');
  }
  
  // 检查订单状态
  if (order.status !== 'shipping') {
    throw new Error('订单状态不正确');
  }
  
  const connection = await getConnection();
  
  try {
    await connection.beginTransaction();
    
    // 更新订单状态为已完成（使用真正的订单ID）
    await connection.execute(
      'UPDATE orders SET status = "completed", complete_time = NOW() WHERE id = ?',
      [order.id]
    );
    
    // 将物品状态改为已售出
    await connection.execute(
      'UPDATE items SET status = "sold" WHERE id = ?',
      [order.item_id]
    );
    
    // 给卖家增加信用分
    await connection.execute(
      'UPDATE users SET credit_score = credit_score + 5 WHERE id = ?',
      [order.seller_id]
    );
    
    await connection.commit();
  } catch (error) {
    await connection.rollback();
    throw error;
  } finally {
    connection.release();
  }
};

/**
 * 取消订单
 * 
 * @param orderIdOrNo - 订单ID或订单号
 * @param userId - 操作用户ID
 */
export const cancelOrder = async (
  orderIdOrNo: string,
  userId: string
): Promise<void> => {
  const order = await getOrderById(orderIdOrNo);
  
  // 检查权限：买家或卖家都可以取消
  if (order.buyer_id !== userId && order.seller_id !== userId) {
    throw new Error('无权操作此订单');
  }
  
  // 检查订单状态：只有待支付和已支付状态可以取消
  if (order.status !== 'pending' && order.status !== 'paid') {
    throw new Error('当前状态不允许取消订单');
  }
  
  const connection = await getConnection();
  
  try {
    await connection.beginTransaction();
    
    // 更新订单状态（使用真正的订单ID）
    await connection.execute(
      'UPDATE orders SET status = "cancelled" WHERE id = ?',
      [order.id]
    );
    
    // 恢复物品状态为已发布
    await connection.execute(
      'UPDATE items SET status = "published" WHERE id = ?',
      [order.item_id]
    );
    
    // 如果是卖家取消已支付订单，扣减信用分
    if (order.status === 'paid' && order.seller_id === userId) {
      await connection.execute(
        'UPDATE users SET credit_score = GREATEST(0, credit_score - 10) WHERE id = ?',
        [order.seller_id]
      );
    }
    
    await connection.commit();
  } catch (error) {
    await connection.rollback();
    throw error;
  } finally {
    connection.release();
  }
};

/**
 * 获取用户的订单列表
 * 
 * @param userId - 用户ID
 * @param role - 角色：buyer买家 或 seller卖家
 * @param status - 订单状态筛选
 * @param page - 页码
 * @param pageSize - 每页数量
 */
export const getUserOrders = async (
  userId: string,
  role: 'buyer' | 'seller',
  status?: string,
  page: number = 1,
  pageSize: number = 10
): Promise<{ orders: Order[]; total: number }> => {
  const conditions: string[] = [];
  const values: any[] = [];
  
  // 根据角色筛选
  if (role === 'buyer') {
    conditions.push('o.buyer_id = ?');
  } else {
    conditions.push('o.seller_id = ?');
  }
  values.push(userId);
  
  // 状态筛选
  if (status) {
    conditions.push('o.status = ?');
    values.push(status);
  }
  
  const whereClause = `WHERE ${conditions.join(' AND ')}`;
  const offset = (page - 1) * pageSize;
  
  // 查询总数
  const countResult = await query<{ total: number } & RowDataPacket>(
    `SELECT COUNT(*) as total FROM orders o ${whereClause}`,
    values
  );
  const total = countResult[0].total;
  
  // 查询订单列表（包含物品信息）
  const orders = await query<Order>(
    `SELECT o.*, i.title as item_title, i.images as item_images, i.price as item_price
     FROM orders o
     LEFT JOIN items i ON o.item_id = i.id
     ${whereClause}
     ORDER BY o.created_at DESC
     LIMIT ? OFFSET ?`,
    [...values, pageSize, offset]
  );
  
  return { orders, total };
};

/**
 * 创建评价
 * 
 * @param reviewerId - 评价者ID
 * @param params - 评价参数
 */
export const createReview = async (
  reviewerId: string,
  params: CreateReviewParams
): Promise<number> => {
  const { order_id, rating, content, images, is_anonymous } = params;
  
  // 获取订单信息
  const order = await getOrderById(order_id);
  
  // 检查订单状态
  if (order.status !== 'completed') {
    throw new Error('只有已完成的订单可以评价');
  }
  
  // 确定被评价者
  let reviewedId: string;
  if (order.buyer_id === reviewerId) {
    // 买家评价卖家
    reviewedId = order.seller_id;
  } else if (order.seller_id === reviewerId) {
    // 卖家评价买家
    reviewedId = order.buyer_id;
  } else {
    throw new Error('无权评价此订单');
  }
  
  // 检查是否已评价（使用真正的订单ID）
  const existingReviews = await query<Review>(
    'SELECT id FROM reviews WHERE order_id = ? AND reviewer_id = ?',
    [order.id, reviewerId]
  );
  
  if (existingReviews.length > 0) {
    throw new Error('您已评价过此订单');
  }
  
  // 创建评价
  const imagesJson = images ? JSON.stringify(images) : null;
  
  // 使用真正的订单ID
  const result = await execute(
    `INSERT INTO reviews (order_id, reviewer_id, reviewed_id, rating, content, images, is_anonymous)
     VALUES (?, ?, ?, ?, ?, ?, ?)`,
    [order.id, reviewerId, reviewedId, rating, content || null, imagesJson, is_anonymous ? 1 : 0]
  );
  
  // 根据评分调整被评价者的信用分
  const creditDelta = rating >= 4 ? 2 : (rating <= 2 ? -3 : 0);
  if (creditDelta !== 0) {
    await userService.updateCreditScore(reviewedId, creditDelta);
  }
  
  return result.insertId;
};

/**
 * 获取用户收到的评价
 * 
 * @param userId - 用户ID
 * @param page - 页码
 * @param pageSize - 每页数量
 */
export const getUserReviews = async (
  userId: string,
  page: number = 1,
  pageSize: number = 10
): Promise<{ reviews: Review[]; total: number }> => {
  const offset = (page - 1) * pageSize;
  
  // 查询总数
  const countResult = await query<{ total: number } & RowDataPacket>(
    'SELECT COUNT(*) as total FROM reviews WHERE reviewed_id = ?',
    [userId]
  );
  const total = countResult[0].total;
  
  // 查询评价列表
  const reviews = await query<Review>(
    `SELECT r.*, 
            CASE WHEN r.is_anonymous = 1 THEN '匿名用户' ELSE u.username END as reviewer_username,
            CASE WHEN r.is_anonymous = 1 THEN NULL ELSE u.avatar END as reviewer_avatar
     FROM reviews r
     LEFT JOIN users u ON r.reviewer_id = u.id
     WHERE r.reviewed_id = ?
     ORDER BY r.created_at DESC
     LIMIT ? OFFSET ?`,
    [userId, pageSize, offset]
  );
  
  return { reviews, total };
};

/**
 * 获取订单的评价
 * 
 * @param orderId - 订单ID
 */
export const getOrderReviews = async (orderId: string): Promise<Review[]> => {
  const reviews = await query<Review>(
    `SELECT r.*, 
            CASE WHEN r.is_anonymous = 1 THEN '匿名用户' ELSE u.username END as reviewer_username
     FROM reviews r
     LEFT JOIN users u ON r.reviewer_id = u.id
     WHERE r.order_id = ?`,
    [orderId]
  );
  
  return reviews;
};

// 导出所有服务方法
export default {
  createOrder,
  getOrderById,
  getOrderDetail,
  payOrder,
  shipOrder,
  completeOrder,
  cancelOrder,
  getUserOrders,
  createReview,
  getUserReviews,
  getOrderReviews,
};
